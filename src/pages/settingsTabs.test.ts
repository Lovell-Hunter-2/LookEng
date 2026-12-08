import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { getAvailableSettingsTabs, resolveActiveSettingsTab } from './settingsTabs';

describe('Settings Top-Level Tabs', () => {
  it('shows only general settings tab for non-admin users', () => {
    const tabs = getAvailableSettingsTabs(false);
    assert.deepEqual(tabs, [{ id: 'general', label: 'Cài đặt chung' }]);
    assert.equal(resolveActiveSettingsTab('admin', false), 'general');
    assert.equal(resolveActiveSettingsTab('general', false), 'general');
  });

  it('shows both Cài đặt chung and Admin Dashboard tabs for verified admins', () => {
    const tabs = getAvailableSettingsTabs(true);
    assert.deepEqual(tabs, [
      { id: 'general', label: 'Cài đặt chung' },
      { id: 'admin', label: 'Admin Dashboard' },
    ]);
    assert.equal(resolveActiveSettingsTab('admin', true), 'admin');
    assert.equal(resolveActiveSettingsTab('general', true), 'general');
    assert.equal(resolveActiveSettingsTab(null, true), 'general');
  });
});
