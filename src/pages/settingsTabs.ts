export type SettingsMainTab = 'general' | 'admin';

export interface SettingsTabOption {
  id: SettingsMainTab;
  label: string;
}

export function getAvailableSettingsTabs(canAccessAdmin: boolean): SettingsTabOption[] {
  if (!canAccessAdmin) {
    return [{ id: 'general', label: 'Cài đặt chung' }];
  }
  return [
    { id: 'general', label: 'Cài đặt chung' },
    { id: 'admin', label: 'Admin Dashboard' },
  ];
}

export function resolveActiveSettingsTab(
  requestedTab: string | null | undefined,
  canAccessAdmin: boolean
): SettingsMainTab {
  if (canAccessAdmin && requestedTab === 'admin') {
    return 'admin';
  }
  return 'general';
}
