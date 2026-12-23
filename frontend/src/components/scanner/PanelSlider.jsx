// A slider with its name and what it is at (`says`), in the camera's panel.
export default function PanelSlider({ id, label, says, min, max, step, value, onChange }) {
  return (
    <div className="scan-slider">
      <label htmlFor={id}>{label}</label>
      <span>{says}</span>
      <input id={id} type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(parseFloat(e.target.value))} />
    </div>
  );
}
