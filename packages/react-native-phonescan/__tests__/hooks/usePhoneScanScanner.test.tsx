import React from 'react';
import ReactTestRenderer from 'react-test-renderer';

import type { PhoneScanClient } from '../../src/createPhoneScanClient';
import type { BootloaderDeviceInfo } from '../../src/domain/entities/FirmwareTypes';
import type { UsbDeviceInfo } from '../../src/domain/entities/UsbSerialTypes';
import {
  usePhoneScanScanner,
  type UsePhoneScanScannerActions,
  type UsePhoneScanScannerOptions,
  type UsePhoneScanScannerState,
} from '../../src/hooks/usePhoneScanScanner';
import {
  createMockFirmwareFlash,
  createMockUsbSerial,
} from '../helpers/mockFactories';

function makeDevice(deviceId: number): UsbDeviceInfo {
  return {
    deviceId,
    vendorId: 0x1209,
    productId: 0xc55c,
    deviceName: `PhoneScan-${deviceId}`,
    hasPermission: true,
    isPhoneScan: true,
  };
}

function makeBootloaderDevice(deviceId: number): BootloaderDeviceInfo {
  return {
    deviceId,
    vendorId: 0x4348,
    productId: 0x55e0,
    deviceName: `CH55x-${deviceId}`,
    hasPermission: true,
    isBootloader: true,
  };
}

function createMockClient(
  initialDevices: UsbDeviceInfo[] = [makeDevice(7)],
  initialBootloaders: BootloaderDeviceInfo[] = [],
) {
  let connectionListener: ((connected: boolean) => void) | null = null;
  let devicesChangedListener:
    | ((reason: 'attached' | 'detached', deviceId: number) => void)
    | null = null;
  let bootloaderChangedListener:
    | ((reason: 'attached' | 'detached', deviceId: number) => void)
    | null = null;
  let currentDevices = [...initialDevices];
  let currentBootloaders = [...initialBootloaders];

  const usbSerialRepository = createMockUsbSerial({
    listDevices: jest.fn(async () => currentDevices),
    onConnectionState: jest.fn(listener => {
      connectionListener = listener;
      return jest.fn();
    }),
    onDevicesChanged: jest.fn(listener => {
      devicesChangedListener = listener;
      return jest.fn();
    }),
  });

  const firmwareFile = {
    name: 'phonescan-v2.bin',
    size: 4096,
    format: 'bin' as const,
    base64: 'AAAA',
  };

  const firmwareFlashRepository = createMockFirmwareFlash({
    pickFirmwareFile: jest.fn(async () => firmwareFile),
    listBootloaderDevices: jest.fn(async () => currentBootloaders),
    onDevicesChanged: jest.fn(listener => {
      bootloaderChangedListener = listener;
      return jest.fn();
    }),
  });

  const client: PhoneScanClient = {
    platform: 'android',
    usbSerialRepository,
    firmwareFlashRepository,
    listUsbDevices: { execute: usbSerialRepository.listDevices } as never,
    connectScanner: { execute: jest.fn(async () => undefined) } as never,
    disconnectScanner: { execute: jest.fn(async () => undefined) } as never,
    sendPhoneScanCommand: { execute: jest.fn(async () => undefined) } as never,
    pickFirmwareFile: {
      execute: firmwareFlashRepository.pickFirmwareFile,
    } as never,
    flashFirmware: {
      execute: jest.fn(async () => ({
        success: true,
        bytesWritten: 4096,
        bootloaderVersion: '2.4.0',
        mcuId: 0x55,
        chipId: [1, 2, 3, 4],
      })),
    } as never,
  };

  return {
    client,
    firmwareFile,
    setDevices: (devices: UsbDeviceInfo[]) => {
      currentDevices = devices;
    },
    setBootloaderDevices: (devices: BootloaderDeviceInfo[]) => {
      currentBootloaders = devices;
    },
    emitConnectionState: (connected: boolean) => {
      connectionListener?.(connected);
    },
    emitDevicesChanged: (reason: 'attached' | 'detached', deviceId: number) => {
      devicesChangedListener?.(reason, deviceId);
    },
    emitBootloaderDevicesChanged: (
      reason: 'attached' | 'detached',
      deviceId: number,
    ) => {
      bootloaderChangedListener?.(reason, deviceId);
    },
  };
}

async function mountHook(
  client: PhoneScanClient,
  options?: UsePhoneScanScannerOptions,
) {
  let latest!: UsePhoneScanScannerState & UsePhoneScanScannerActions;

  function Harness() {
    latest = usePhoneScanScanner(client, options);
    return null;
  }

  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await ReactTestRenderer.act(async () => {
    renderer = ReactTestRenderer.create(<Harness />);
  });

  return {
    getCurrent: () => latest,
    unmount: async () => {
      await ReactTestRenderer.act(async () => {
        renderer.unmount();
      });
    },
  };
}

describe('usePhoneScanScanner firmware persistence & unplug/replug gate', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('keeps firmwareFile, suppresses auto-connect for the rebooted device, and unlocks after unplug + replug + connect', async () => {
    const {
      client,
      firmwareFile,
      setDevices,
      emitDevicesChanged,
    } = createMockClient([makeDevice(7)]);
    const mounted = await mountHook(client, { autoConnect: true });

    expect(mounted.getCurrent().status).toBe('connected');
    expect(client.connectScanner.execute).toHaveBeenCalledTimes(1);

    await ReactTestRenderer.act(async () => {
      await mounted.getCurrent().pickFirmware();
    });
    expect(mounted.getCurrent().firmwareFile).toEqual(firmwareFile);
    expect(mounted.getCurrent().flashNeedsReconnect).toBe(false);

    // Simulate device rebooting into CDC with a new deviceId (8) right after flash.
    setDevices([makeDevice(8)]);
    await ReactTestRenderer.act(async () => {
      const pending = mounted.getCurrent().flashFirmware();
      await jest.advanceTimersByTimeAsync(1000);
      await pending;
    });

    expect(mounted.getCurrent().firmwareFile).toEqual(firmwareFile);
    expect(mounted.getCurrent().flashStatus).toBe('success');
    expect(mounted.getCurrent().flashNeedsReconnect).toBe(true);
    expect(mounted.getCurrent().status).toBe('idle');
    expect(mounted.getCurrent().flashMessage).toContain('Unplug device');

    // Rebooted device (8) must NOT auto-connect.
    await ReactTestRenderer.act(async () => {
      await jest.advanceTimersByTimeAsync(6000);
    });
    expect(client.connectScanner.execute).toHaveBeenCalledTimes(1);
    expect(mounted.getCurrent().flashNeedsReconnect).toBe(true);

    // Even a manual Connect before unplugging does NOT unlock flashing.
    await ReactTestRenderer.act(async () => {
      await mounted.getCurrent().connect();
    });
    expect(mounted.getCurrent().status).toBe('connected');
    expect(mounted.getCurrent().flashNeedsReconnect).toBe(true);

    // Physically unplug device 8.
    setDevices([]);
    await ReactTestRenderer.act(async () => {
      await mounted.getCurrent().disconnect();
      emitDevicesChanged('detached', 8);
    });
    expect(mounted.getCurrent().flashNeedsReconnect).toBe(true);
    expect(mounted.getCurrent().flashMessage).toContain('Connect PhoneScan');

    // Plug in next scanner (device 9) -> auto-connects after 500ms settle and unlocks.
    setDevices([makeDevice(9)]);
    await ReactTestRenderer.act(async () => {
      emitDevicesChanged('attached', 9);
      await jest.advanceTimersByTimeAsync(600);
    });

    expect(mounted.getCurrent().status).toBe('connected');
    expect(mounted.getCurrent().flashNeedsReconnect).toBe(false);
    expect(mounted.getCurrent().flashStatus).toBe('idle');
    expect(mounted.getCurrent().firmwareFile).toEqual(firmwareFile);
    expect(mounted.getCurrent().flashMessage).toBeNull();

    await mounted.unmount();
  });

  it('unlocks when native onConnectionState(true) fires after post-flash unplug and replug', async () => {
    const {
      client,
      firmwareFile,
      setDevices,
      emitConnectionState,
      emitDevicesChanged,
    } = createMockClient([makeDevice(7)]);
    const mounted = await mountHook(client);

    await ReactTestRenderer.act(async () => {
      await mounted.getCurrent().connect();
      await mounted.getCurrent().pickFirmware();
    });

    setDevices([makeDevice(8)]);
    await ReactTestRenderer.act(async () => {
      const pending = mounted.getCurrent().flashFirmware();
      await jest.advanceTimersByTimeAsync(900);
      await pending;
    });

    expect(mounted.getCurrent().flashNeedsReconnect).toBe(true);

    // Unplug device 8, then plug device 9 and emit native connected event.
    setDevices([]);
    await ReactTestRenderer.act(async () => {
      emitDevicesChanged('detached', 8);
    });
    setDevices([makeDevice(9)]);
    await ReactTestRenderer.act(async () => {
      emitDevicesChanged('attached', 9);
      emitConnectionState(true);
    });

    expect(mounted.getCurrent().status).toBe('connected');
    expect(mounted.getCurrent().flashNeedsReconnect).toBe(false);
    expect(mounted.getCurrent().flashStatus).toBe('idle');
    expect(mounted.getCurrent().firmwareFile).toEqual(firmwareFile);

    await mounted.unmount();
  });

  it('keeps flashNeedsReconnect locked if another file is picked or cleared before unplug + connect', async () => {
    const { client, setDevices, emitDevicesChanged } = createMockClient([
      makeDevice(7),
    ]);
    const secondFile = {
      name: 'phonescan-v3.bin',
      size: 8192,
      format: 'bin' as const,
      base64: 'BBBB',
    };
    const mounted = await mountHook(client);

    await ReactTestRenderer.act(async () => {
      await mounted.getCurrent().connect();
      await mounted.getCurrent().pickFirmware();
    });

    setDevices([makeDevice(8)]);
    await ReactTestRenderer.act(async () => {
      const pending = mounted.getCurrent().flashFirmware();
      await jest.advanceTimersByTimeAsync(900);
      await pending;
    });

    expect(mounted.getCurrent().flashNeedsReconnect).toBe(true);

    (client.pickFirmwareFile.execute as jest.Mock).mockResolvedValueOnce(
      secondFile,
    );
    await ReactTestRenderer.act(async () => {
      await mounted.getCurrent().connect();
      await mounted.getCurrent().pickFirmware();
    });

    expect(mounted.getCurrent().firmwareFile).toEqual(secondFile);
    expect(mounted.getCurrent().flashNeedsReconnect).toBe(true);
    expect(mounted.getCurrent().flashMessage).toContain('Unplug PhoneScan');

    // Calling flashFirmware directly while locked does not invoke flash.
    await ReactTestRenderer.act(async () => {
      await mounted.getCurrent().flashFirmware();
    });
    expect(client.flashFirmware.execute).toHaveBeenCalledTimes(1);

    // Clear removes file but preserves unplug/connect gate.
    await ReactTestRenderer.act(async () => {
      mounted.getCurrent().clearFirmware();
    });
    expect(mounted.getCurrent().firmwareFile).toBeNull();
    expect(mounted.getCurrent().flashNeedsReconnect).toBe(true);

    setDevices([]);
    await ReactTestRenderer.act(async () => {
      emitDevicesChanged('detached', 8);
    });
    setDevices([makeDevice(9)]);
    await ReactTestRenderer.act(async () => {
      emitDevicesChanged('attached', 9);
    });
    await ReactTestRenderer.act(async () => {
      await mounted.getCurrent().connect();
    });
    expect(mounted.getCurrent().flashNeedsReconnect).toBe(false);
    expect(mounted.getCurrent().flashMessage).toBeNull();

    await mounted.unmount();
  });

  it('keeps firmwareFile and does not lock on failed flash so user can retry', async () => {
    const { client, firmwareFile, setDevices, emitDevicesChanged } =
      createMockClient([makeDevice(7)]);
    (client.flashFirmware.execute as jest.Mock).mockRejectedValueOnce(
      new Error('Bootloader timeout'),
    );
    const mounted = await mountHook(client);

    await ReactTestRenderer.act(async () => {
      await mounted.getCurrent().connect();
      await mounted.getCurrent().pickFirmware();
    });

    await ReactTestRenderer.act(async () => {
      const pending = mounted.getCurrent().flashFirmware();
      await jest.advanceTimersByTimeAsync(900);
      await pending;
    });

    expect(mounted.getCurrent().firmwareFile).toEqual(firmwareFile);
    expect(mounted.getCurrent().flashStatus).toBe('error');
    expect(mounted.getCurrent().flashNeedsReconnect).toBe(false);
    expect(mounted.getCurrent().flashMessage).toBe('Bootloader timeout');

    // Retry succeeds immediately without requiring unplug first.
    setDevices([makeDevice(8)]);
    await ReactTestRenderer.act(async () => {
      const pending = mounted.getCurrent().flashFirmware();
      await jest.advanceTimersByTimeAsync(900);
      await pending;
    });

    expect(client.flashFirmware.execute).toHaveBeenCalledTimes(2);
    expect(mounted.getCurrent().flashStatus).toBe('success');
    expect(mounted.getCurrent().flashNeedsReconnect).toBe(true);

    // Cleanly allow next device after unplug.
    setDevices([]);
    await ReactTestRenderer.act(async () => {
      emitDevicesChanged('detached', 8);
    });
    expect(mounted.getCurrent().flashMessage).toContain('Connect PhoneScan');

    await mounted.unmount();
  });

  it('does not retry connect when USB permission is denied', async () => {
    const { client } = createMockClient([makeDevice(7)]);
    (client.connectScanner.execute as jest.Mock).mockRejectedValue(
      new Error('USB permission denied'),
    );
    const mounted = await mountHook(client);

    await ReactTestRenderer.act(async () => {
      const pending = mounted.getCurrent().connect();
      await jest.advanceTimersByTimeAsync(500);
      await pending;
    });

    expect(client.connectScanner.execute).toHaveBeenCalledTimes(1);
    expect(mounted.getCurrent().status).toBe('idle');
    expect(mounted.getCurrent().errorMessage).toContain('USB permission denied');

    await mounted.unmount();
  });

  it('detects brand-new CH55x bootloader devices, flashes with enterBootloader=false, and unlocks for next blank CH55x board after unplug', async () => {
    const {
      client,
      firmwareFile,
      setDevices,
      setBootloaderDevices,
      emitDevicesChanged,
      emitBootloaderDevicesChanged,
    } = createMockClient([], [makeBootloaderDevice(50)]);
    const mounted = await mountHook(client);

    expect(mounted.getCurrent().devices).toEqual([]);
    expect(mounted.getCurrent().bootloaderDevices).toEqual([
      makeBootloaderDevice(50),
    ]);

    await ReactTestRenderer.act(async () => {
      await mounted.getCurrent().pickFirmware();
    });

    // Blank board 1 flashes directly without sending CDC `bootloader` command, then boots into PhoneScan (51).
    setBootloaderDevices([]);
    setDevices([makeDevice(51)]);
    await ReactTestRenderer.act(async () => {
      const pending = mounted.getCurrent().flashFirmware();
      await jest.advanceTimersByTimeAsync(900);
      await pending;
    });

    expect(client.flashFirmware.execute).toHaveBeenCalledWith({
      firmwareBase64: firmwareFile.base64,
      enterBootloader: false,
    });
    expect(mounted.getCurrent().flashNeedsReconnect).toBe(true);

    // Unplug flashed board 1 (51), then plug in blank board 2 (52 in CH55x ISP mode).
    setDevices([]);
    await ReactTestRenderer.act(async () => {
      emitDevicesChanged('detached', 51);
    });
    expect(mounted.getCurrent().flashNeedsReconnect).toBe(true);

    setBootloaderDevices([makeBootloaderDevice(52)]);
    await ReactTestRenderer.act(async () => {
      emitBootloaderDevicesChanged('attached', 52);
    });

    expect(mounted.getCurrent().bootloaderDevices).toEqual([
      makeBootloaderDevice(52),
    ]);
    expect(mounted.getCurrent().flashNeedsReconnect).toBe(false);
    expect(mounted.getCurrent().flashStatus).toBe('idle');

    await mounted.unmount();
  });

  it('blocks flashFirmware when neither PhoneScan nor CH55x bootloader is connected', async () => {
    const { client } = createMockClient([], []);
    const mounted = await mountHook(client);

    await ReactTestRenderer.act(async () => {
      await mounted.getCurrent().pickFirmware();
    });

    await ReactTestRenderer.act(async () => {
      await mounted.getCurrent().flashFirmware();
    });

    expect(client.flashFirmware.execute).not.toHaveBeenCalled();
    expect(mounted.getCurrent().flashMessage).toBe(
      'Connect PhoneScan or a CH55X device.',
    );

    await mounted.unmount();
  });
});
