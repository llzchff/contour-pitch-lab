/**
 * Piano-roll colours and fonts, shared by the live renderer and the PNG
 * exporter so an exported image matches the screen exactly.
 */
export const MONO = '"JetBrains Mono Variable", ui-monospace, "SF Mono", Menlo, monospace';

export const SANS = '"Inter Variable", Inter, ui-sans-serif, system-ui, sans-serif';

export const C = {
  rowWhite: '#0E1118',
  rowBlack: '#0A0C11',
  rowLine: 'rgba(255,255,255,0.028)',
  octaveLine: '#2A3144',
  gridMajor: 'rgba(255,255,255,0.065)',
  gridMinor: 'rgba(255,255,255,0.025)',
  noteFill: '#E3960F',
  noteBorder: 'rgba(253,224,71,0.6)',
  noteText: '#1C1203',
  alertFill: '#DC3A55',
  alertBorder: 'rgba(254,205,211,0.55)',
  alertText: '#FFF1F2',
  noteSel: '#FBBF24',
  alertSel: '#FB7185',
  selBorder: '#FFFFFF',
  alertZone: 'rgba(244,63,94,0.045)',
  alertLine: 'rgba(244,63,94,0.75)',
  contour: '#38BDF8',
  contourGlow: 'rgba(56,189,248,0.16)',
  ink3: '#808AA2',
  panel: '#131722',
  line: '#23293A',
} as const;
