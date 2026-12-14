import { useId } from "react";

// A glass waveform. Each bar catches the same light at a different height.
export default function PulseIllustration() {
  const id = useId();
  const fills = name => "url(#" + id + name + ")";
  return (
    <svg className="welcome-art" viewBox="0 0 320 208" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id={id+"depth"} x1="0" y1="0" x2=".75" y2="1">
          <stop stopColor="white" /><stop offset=".12" stopColor="var(--pearl)" />
          <stop offset=".36" stopColor="var(--jewel)" /><stop offset=".72" stopColor="var(--spectrum)" />
          <stop offset=".92" stopColor="var(--depth)" /><stop offset="1" stopColor="var(--pearl)" />
        </linearGradient>
        <linearGradient id={id+"shine"}>
          <stop stopColor="var(--depth)" stopOpacity=".6" /><stop offset=".16" stopColor="white" stopOpacity=".42" />
          <stop offset=".45" stopColor="white" stopOpacity="0" /><stop offset=".91" stopColor="var(--depth)" stopOpacity=".38" />
          <stop offset="1" stopColor="var(--pearl)" />
        </linearGradient>
        <linearGradient id={id+"edge"} x2=".3" y2="1">
          <stop stopColor="white" /><stop offset=".44" stopColor="var(--pearl)" stopOpacity=".12" />
          <stop offset="1" stopColor="var(--spectrum)" />
        </linearGradient>
        <radialGradient id={id+"bead"} cx=".33" cy=".2" r=".85">
          <stop stopColor="white" /><stop offset=".28" stopColor="var(--pearl)" /><stop offset=".78" stopColor="var(--depth)" /><stop offset="1" stopColor="var(--spectrum)" />
        </radialGradient>
      </defs>
      <g transform="rotate(-10 160 104)">
        {[28,62,126,100,175,117,66,89,35].map((h,i) => (
          <g key={i} transform={"translate("+(38+i*27)+" "+(104-h/2)+")"}>
            <rect width="27" height={h} rx="13.5" fill={fills("depth")} />
            <rect width="27" height={h} rx="13.5" fill={fills("shine")} stroke={fills("edge")} />
            <path d="M4 14Q4 5 13 4" stroke="white" strokeWidth="2.4" strokeLinecap="round" opacity=".82" />
          </g>
        ))}
      </g>
      {[[62,64,7],[249,153,11],[273,132,4],[216,24,4],[34,145,4]].map(([cx,cy,r]) =>
        <circle key={cx} cx={cx} cy={cy} r={r} fill={fills("bead")} stroke={fills("edge")} />
      )}
    </svg>
  );
}
