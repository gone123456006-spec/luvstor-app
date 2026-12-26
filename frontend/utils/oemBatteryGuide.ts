import * as Device from 'expo-device';
import { Linking, Platform } from 'react-native';

export interface OemBatteryGuide {
  id: 'xiaomi' | 'oppo' | 'vivo' | 'samsung' | 'android';
  brandLabel: string;
  title: string;
  subtitle: string;
  steps: string[];
}

/**
 * Detect Android OEM skins known for aggressive background task killing so we
 * can show tailored battery/autostart steps for reliable messages & calls.
 * Returns null on iOS / web.
 */
export function getOemBatteryGuide(): OemBatteryGuide | null {
  if (Platform.OS !== 'android') return null;

  const raw = `${Device.manufacturer ?? ''} ${Device.brand ?? ''}`.toLowerCase();

  if (
    raw.includes('xiaomi') ||
    raw.includes('redmi') ||
    raw.includes('poco')
  ) {
    return {
      id: 'xiaomi',
      brandLabel: 'MIUI / HyperOS',
      title: 'Allow background activity',
      subtitle: 'Prevent delayed messages & missed calls on Xiaomi / Redmi / POCO.',
      steps: [
        'Tap the button below to open Luvstor App info.',
        'Open Battery saver and choose "No restrictions".',
        'Enable "Autostart" (or Background autostart) so calls wake the app.',
      ],
    };
  }

  if (
    raw.includes('oppo') ||
    raw.includes('realme') ||
    raw.includes('oneplus')
  ) {
    return {
      id: 'oppo',
      brandLabel: 'ColorOS / OxygenOS',
      title: 'Allow background activity',
      subtitle: 'Prevent delayed messages & missed calls on Oppo / Realme / OnePlus.',
      steps: [
        'Tap the button below to open Luvstor App info.',
        'Open Battery usage and turn on "Allow background activity".',
        'Enable "Allow auto-launch" if shown on your device.',
      ],
    };
  }

  if (raw.includes('vivo') || raw.includes('iqoo')) {
    return {
      id: 'vivo',
      brandLabel: 'OriginOS / FuntouchOS',
      title: 'Allow background activity',
      subtitle: 'Prevent delayed messages & missed calls on Vivo / iQOO.',
      steps: [
        'Tap the button below to open Luvstor App info.',
        'Open Battery and choose "High background power consumption" or "Unrestricted".',
        'Enable "Autostart" in App permissions if available.',
      ],
    };
  }

  if (raw.includes('samsung')) {
    return {
      id: 'samsung',
      brandLabel: 'One UI',
      title: 'Keep Luvstor unrestricted',
      subtitle: 'Prevent Samsung battery saver from delaying messages or calls.',
      steps: [
        'Tap the button below to open Luvstor App info.',
        'Open Battery and select "Unrestricted".',
        'In Device care → Battery → Background usage limits, remove Luvstor from Deep sleeping apps.',
      ],
    };
  }

  return {
    id: 'android',
    brandLabel: 'Android',
    title: 'Allow unrestricted battery',
    subtitle: 'Keep background notifications and incoming calls instant.',
    steps: [
      'Tap the button below to open Luvstor App info.',
      'Open App battery usage (or Battery).',
      'Select "Unrestricted" so background messages arrive immediately.',
    ],
  };
}

export async function openAppBatterySettings(): Promise<void> {
  try {
    await Linking.openSettings();
  } catch {
    // System settings unavailable on restricted builds/emulators
  }
}
