// ============================================================================
// GAUGE CONSTANTS
// Mayhem OS — Embedded reference data + context
// ============================================================================

/**
 * RNO4 Project Context — Auto-injected into every query
 */
export const RNO4_CONTEXT = {
  project_name: 'RNO4',
  project_full: 'Switch Data Center RNO4',
  location: 'Reno/Sparks, NV',
  contractor: 'ACCO Engineered Systems',
  foreman: 'Dave Douglas',
  trade: 'Steamfitting / HVAC',
  systems: [
    'Chilled Water (CHWS/CHWR)',
    'Condenser Water (CWS/CWR)',
    'Hot Water Reheat',
    'Refrigeration',
    'Data Center Cooling',
  ],
  sop_prefixes: ['ACCO-HVAC', 'ACCO-SAFE', 'SWITCH-RNO4', 'ACCO-PROC'],
  valve_tag_prefixes: ['CHWS', 'CHWR', 'CWS', 'CWR', 'HWR'],
  torque_spec_source: 'ACCO Project Spec / Manufacturer Data',
  commissioning_source: 'SWITCH-RNO4-CX-001',
};

/**
 * Standard Pipe Dimensions (Schedule 40) — for quick reference
 */
export const PIPE_SCHEDULE_40 = {
  '0.5': { od: 0.84, wall: 0.109, id: 0.622, weight: 0.85 },
  '0.75': { od: 1.05, wall: 0.113, id: 0.824, weight: 1.13 },
  '1': { od: 1.315, wall: 0.133, id: 1.049, weight: 1.68 },
  '1.25': { od: 1.66, wall: 0.14, id: 1.38, weight: 2.27 },
  '1.5': { od: 1.9, wall: 0.145, id: 1.61, weight: 2.72 },
  '2': { od: 2.375, wall: 0.154, id: 2.067, weight: 3.65 },
  '2.5': { od: 2.875, wall: 0.203, id: 2.469, weight: 5.79 },
  '3': { od: 3.5, wall: 0.216, id: 3.068, weight: 7.58 },
  '4': { od: 4.5, wall: 0.237, id: 4.026, weight: 10.79 },
  '6': { od: 6.625, wall: 0.28, id: 6.065, weight: 18.97 },
  '8': { od: 8.625, wall: 0.322, id: 7.981, weight: 28.55 },
  '10': { od: 10.75, wall: 0.365, id: 10.02, weight: 40.48 },
  '12': { od: 12.75, wall: 0.406, id: 11.938, weight: 53.52 },
};

/**
 * Refrigerant PT Charts (simplified — critical temps for common checks)
 */
export const REFRIGERANT_PT = {
  'R410A': {
    '0°F': { psig: 36 },
    '32°F': { psig: 102 },
    '70°F': { psig: 201 },
    '100°F': { psig: 316 },
    '120°F': { psig: 403 },
  },
  'R134a': {
    '0°F': { psig: 10 },
    '32°F': { psig: 30 },
    '70°F': { psig: 71 },
    '100°F': { psig: 124 },
    '120°F': { psig: 160 },
  },
  'R404A': {
    '0°F': { psig: 24 },
    '32°F': { psig: 64 },
    '70°F': { psig: 128 },
    '100°F': { psig: 196 },
    '120°F': { psig: 252 },
  },
};

/**
 * Wire Ampacity (THHN/THWN-2, 75°C rated, in conduit)
 */
export const WIRE_AMPACITY_75C = {
  '14': 20,
  '12': 25,
  '10': 35,
  '8': 50,
  '6': 65,
  '4': 85,
  '3': 100,
  '2': 115,
  '1': 130,
  '1/0': 150,
  '2/0': 175,
  '3/0': 200,
  '4/0': 230,
};

/**
 * Common HVAC Quick Reference
 */
export const HVAC_QUICK_REFS = {
  cfm_per_ton: {
    cooling: '400 CFM/ton (standard)',
    heating: '450 CFM/ton (heat pump)',
    range: '350-450 CFM/ton',
  },
  gpm_per_ton: {
    chilled_water: '2.4 GPM/ton (at 10°F ΔT)',
    condenser_water: '3.0 GPM/ton',
    hot_water: '2.0 GPM/ton (at 20°F ΔT)',
  },
  velocity_limits: {
    chilled_water: '5-10 ft/s (max 12)',
    condenser_water: '6-12 ft/s',
    steam_low: '4,000-6,000 fpm',
    steam_high: '6,000-10,000 fpm',
  },
  pressure_test: {
    hydronic: '1.5 × design pressure (min 100 psig)',
    refrigeration: '150-300 psig nitrogen (system dependent)',
    duration: '4 hours minimum, no drop > 5%',
  },
};

/**
 * Formatting helpers for Telegram Markdown
 */
export function escapeMarkdown(text: string): string {
  return text
    .replace(/_/g, '\\_')
    .replace(/\*/g, '\\*')
    .replace(/\[/g, '\\[')
    .replace(/\]/g, '\\]');
}

/**
 * Truncate with ellipsis
 */
export function truncate(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  return text.substring(0, maxLength - 3) + '...';
}
