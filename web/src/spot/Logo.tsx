// Logo: the MERIDIANSWELL wordmark between two short hairlines (one over the start, one under
// the end), in the current text colour. Replace this file to swap the logo.

export function Logo({ className = '' }: { className?: string }) {
  return (
    <span className={`inline-flex flex-col leading-none ${className}`} role="img" aria-label="MeridianSwell">
      <span aria-hidden className="mb-1 h-px w-[58%] bg-current opacity-70" />
      <span aria-hidden className="font-display text-[21px] font-extrabold tracking-[0.06em] uppercase">
        Meridian<span className="font-semibold">swell</span>
      </span>
      <span aria-hidden className="mt-1 h-px w-[42%] self-end bg-current opacity-70" />
    </span>
  )
}
