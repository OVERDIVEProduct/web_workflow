// Original Figma SVG exports; keep intrinsic dimensions to avoid deforming the letters.
export const LOGO_WIDTH = 1316;
export const LOGO_HEIGHT = 179.704;
export const LOGO_EASING = 'cubic-bezier(0.22, 0, 0.2, 1)';
export const logoAssets = {
  'letter-v1.svg': { width: 136.395, height: 175.412 },
  'letter-e1.svg': { width: 114.871, height: 173.641 },
  'letter-r1.svg': { width: 133.175, height: 175.412 },
  'letter-r2.svg': { width: 133.175, height: 175.412 },
  'letter-i.svg': { width: 45.37, height: 171.457 },
  'letter-v2.svg': { width: 136.396, height: 175.412 },
  'letter-e2.svg': { width: 114.87, height: 173.641 },
  'letter-o.svg': { width: 164.389, height: 179.704 },
  'wire-o.svg': { width: 50.905, height: 8.997 },
  'port-gold-small.svg': { width: 27.87, height: 27.87 },
  'port-ring-o-next.svg': { width: 35.322, height: 35.322 },
  'port-dark.svg': { width: 27.87, height: 27.87 },
  'port-ring-o-right.svg': { width: 35.321, height: 35.322 },
  'port-dark-o-left.svg': { width: 27.87, height: 27.87 },
  'port-ring-o-left.svg': { width: 35.321, height: 35.322 },
  'mask-open.svg': { width: 246.584, height: 269.556 },
  'letter-d.svg': { width: 150.95, height: 175.41 },
  'letter-d-detail.svg': { width: 0.130005, height: 0.57 },
  'wire-d-left.svg': { width: 112.384, height: 7.436 },
  'wire-d-right.svg': { width: 76.409, height: 7.436 },
  'wire-closed.svg': { width: 154.393, height: 8.997 },
  'port-gold-large-left.svg': { width: 28.03, height: 28.03 },
  'port-ring-r-left.svg': { width: 35.523, height: 35.524 },
  'port-gold-large-right.svg': { width: 28.03, height: 28.03 },
  'port-ring-r-right.svg': { width: 35.523, height: 35.524 },
  'port-ring-d-left.svg': { width: 35.321, height: 35.321 },
  'port-ring-d-right.svg': { width: 35.323, height: 35.321 },
  'mask-closed.svg': { width: 164.389, height: 179.704 },
} as const;
export type LogoAsset = keyof typeof logoAssets;

export const logoLetters = [
  { name: 'V1', asset: 'letter-v1.svg', x: 212.041, y: 3.586, closedX: 18.4578 },
  { name: 'E1', asset: 'letter-e1.svg', x: 367.654, y: 4.361, closedX: 18.4578 },
  { name: 'R1', asset: 'letter-r1.svg', x: 504.537, y: 3.586, closedX: 18.4578 },
  { name: 'R2', asset: 'letter-r2.svg', x: 839.878, y: 3.586, closedX: 22.484 },
  { name: 'I', asset: 'letter-i.svg', x: 989.152, y: 6.733, closedX: 22.484 },
  { name: 'V2', asset: 'letter-v2.svg', x: 1052.711, y: 3.586, closedX: 22.484 },
  { name: 'E2', asset: 'letter-e2.svg', x: 1201.13, y: 4.361, closedX: 22.484 },
] as const;

export const logoPorts = [
  { x: 0, y: 75.728, closedX: 0, closedY: 77.102, visible: true, ring: 'port-ring-o-left.svg', inner: 'port-dark-o-left.svg', inset: 3.726 },
  { x: 163.654, y: 75.728, closedX: 163.654, closedY: 76, visible: false, ring: 'port-ring-o-right.svg', inner: 'port-dark.svg', inset: 3.726 },
  { x: 211.248, y: 75.728, closedX: 211.248, closedY: 76, visible: false, ring: 'port-ring-o-next.svg', inner: 'port-gold-small.svg', inset: 3.726 },
  { x: 538.68, y: 83.072, closedX: 164, closedY: 83.105, visible: false, ring: 'port-ring-r-left.svg', inner: 'port-gold-large-left.svg', inset: 3.747 },
  { x: 644.042, y: 81.967, closedX: 164, closedY: 82, visible: false, ring: 'port-ring-d-left.svg', inner: 'port-dark.svg', inset: 3.726 },
  { x: 794.219, y: 81.967, closedX: 154.393, closedY: 77.102, visible: true, ring: 'port-ring-d-right.svg', inner: 'port-dark.svg', inset: 3.726 },
  { x: 876.401, y: 83.072, closedX: 313, closedY: 83, visible: false, ring: 'port-ring-r-right.svg', inner: 'port-gold-large-right.svg', inset: 3.747 },
] as const;

