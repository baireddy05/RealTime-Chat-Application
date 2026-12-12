// The waveform is a static mask. Only the glint and the fading rings move.
export default function PulseBackdrop() {
  return (
    <div aria-hidden="true" className="pulse-backdrop">
      <div className="pulse-band" />
      <div className="pulse-echo" />
    </div>
  );
}
