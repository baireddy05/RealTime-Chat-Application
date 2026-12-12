export default function PulseIllustration({ artworkRef }) {
  return (
        <svg ref={artworkRef} className="welcome-art" viewBox="0 0 320 240" fill="none" aria-hidden="true">
          <defs>
            <linearGradient id="pulse-blue" x1="0" y1="0" x2="0.85" y2="1">
              <stop stopColor="#73dcff" /><stop offset="0.5" stopColor="#3689ff" /><stop offset="1" stopColor="#4056ed" />
            </linearGradient>
            <linearGradient id="pulse-sky" x2="0.8" y2="1">
              <stop stopColor="white" /><stop offset="1" stopColor="#b7e3ff" />
            </linearGradient>
          </defs>
          <g stroke="currentColor" opacity=".28">
            <circle cx="160" cy="118" r="116" strokeDasharray="3 7" />
            <circle cx="160" cy="118" r="96" />
          </g>
          <g transform="rotate(-9 143 105)">
            <path fill="url(#pulse-blue)" d="M101 39h84a43 43 0 0 1 43 43v42a43 43 0 0 1-43 43h-72l-34 20q-8 4-6-5l5-22a43 43 0 0 1-20-36V82a43 43 0 0 1 43-43Z"/>
            <path stroke="white" strokeWidth="9" strokeLinecap="round" strokeLinejoin="round" d="M88 103h25l12-26 15 55 16-62 13 33h26"/>
          </g>
          <g transform="rotate(10 215 164)">
            <path fill="url(#pulse-sky)" d="M189 126h54a29 29 0 0 1 29 29v21a29 29 0 0 1-14 25l4 15q1 5-4 3l-23-14h-46a29 29 0 0 1-29-29v-21a29 29 0 0 1 29-29Z"/>
            {[195,216,237].map(x => <circle key={x} cx={x} cy="165" r="6" fill="#315fec" />)}
          </g>
          <path fill="#50e4bf" d="M254 25q2 18 17 19-15 2-17 19-2-17-17-19 15-1 17-19Z" />
          <path fill="#73bfff" d="M46 129q1 11 11 12-10 1-11 12-1-11-11-12 10-1 11-12Z" />
          <circle cx="116" cy="210" r="4" fill="#62bea9" />
        </svg>
  );
}
