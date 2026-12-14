import {
  ActivityIndicator,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import type {
  BootloaderDeviceInfo,
  UsbDeviceInfo,
} from '@alphaseneca/react-native-phonescan';

interface DeviceListProps {
  devices: UsbDeviceInfo[];
  bootloaderDevices?: BootloaderDeviceInfo[];
  selectedDeviceId: number | null;
  isRefreshing: boolean;
  /** When true, hide manual Refresh — auto-connect owns background discovery. */
  autoConnect?: boolean;
  onSelect: (deviceId: number) => void;
  onRefresh: () => void;
}

export function DeviceList({
  devices,
  bootloaderDevices = [],
  selectedDeviceId,
  isRefreshing,
  autoConnect = false,
  onSelect,
  onRefresh,
}: DeviceListProps) {
  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.title}>Devices</Text>
        {autoConnect ? (
          <Text style={styles.autoLabel}>Auto</Text>
        ) : (
          <Pressable
            onPress={onRefresh}
            disabled={isRefreshing}
            style={styles.refreshButton}>
            {isRefreshing ? (
              <ActivityIndicator size="small" color="#0F766E" />
            ) : (
              <Text style={styles.refreshText}>Refresh</Text>
            )}
          </Pressable>
        )}
      </View>

      {devices.length === 0 && bootloaderDevices.length === 0 ? (
        <Text style={styles.empty}>
          {autoConnect
            ? 'No USB devices. Plug in PhoneScan.'
            : 'No USB devices. Plug in PhoneScan and refresh.'}
        </Text>
      ) : (
        <>
          {devices.length > 0 ? (
            <FlatList
          data={devices}
          keyExtractor={item => String(item.deviceId)}
          scrollEnabled={false}
          renderItem={({item}) => {
            const selected = item.deviceId === selectedDeviceId;
            return (
              <Pressable
                onPress={() => onSelect(item.deviceId)}
                style={[styles.item, selected && styles.itemSelected]}>
                <Text style={styles.itemTitle}>
                  {item.isPhoneScan ? 'PhoneScan' : item.deviceName}
                </Text>
                <Text style={styles.itemMeta}>
                  {item.vendorId.toString(16).toUpperCase()}:
                  {item.productId.toString(16).toUpperCase()}
                  {item.hasPermission ? '' : ' · permission needed'}
                </Text>
              </Pressable>
            );
          }}
        />
          ) : null}
          {bootloaderDevices.map(bl => (
            <View
              key={`bl-${bl.deviceId}`}
              style={[styles.item, styles.bootloaderItem]}>
              <Text style={styles.itemTitle}>CH55x Bootloader (ISP)</Text>
              <Text style={styles.itemMeta}>
                {bl.vendorId.toString(16).toUpperCase()}:
                {bl.productId.toString(16).toUpperCase()} · Blank / ISP mode — ready to flash
              </Text>
            </View>
          ))}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: 8,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  title: {
    fontSize: 16,
    fontWeight: '700',
    color: '#0F172A',
  },
  refreshButton: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    minWidth: 72,
    alignItems: 'flex-end',
  },
  refreshText: {
    color: '#0F766E',
    fontWeight: '600',
  },
  autoLabel: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    color: '#64748B',
    fontWeight: '600',
    fontSize: 13,
  },
  empty: {
    color: '#64748B',
    lineHeight: 20,
  },
  item: {
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    padding: 12,
    marginBottom: 8,
    backgroundColor: '#FFFFFF',
  },
  itemSelected: {
    borderColor: '#0D9488',
    backgroundColor: '#F0FDFA',
  },
  bootloaderItem: {
    borderColor: '#F59E0B',
    backgroundColor: '#FFFBEB',
  },
  itemTitle: {
    fontSize: 16,
    fontWeight: '600',
    color: '#0F172A',
  },
  itemMeta: {
    marginTop: 4,
    fontSize: 13,
    color: '#64748B',
  },
});
