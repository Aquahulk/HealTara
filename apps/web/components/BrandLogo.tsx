// HealTara brand logo (uploaded HT mark, Jan 2027).
// Variants in /public: logo.svg (transparent, black T — light backgrounds),
// logo-dark.svg (transparent, white T — dark backgrounds). PNG/ICO/OG
// variants are generated at build by scripts/generate-logo-assets.mjs.
// Old logo: /public/logo-old.svg (teal/blue gradient cross) — kept.
export default function BrandLogo({ dark = false, className = "h-9 w-auto" }: { dark?: boolean; className?: string }) {
  return <img src={dark ? "/logo-dark.svg" : "/logo.svg"} alt="HealTara" className={`${className} shrink-0 object-contain`} />;
}
