export default function BrandLogo({ compact = false }: { compact?: boolean }) {
  return <img className={`brand-logo${compact ? ' brand-logo-compact' : ''}`}
    src={`/images/brand/${compact ? 'LOGO-OD' : 'LOGO-OVERDRIVE'}.svg`}
    width={compact ? 32 : 180} height={compact ? 30 : 25} alt="" />;
}
