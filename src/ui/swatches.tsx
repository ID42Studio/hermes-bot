import { AVATAR_SWATCHES } from "../bots/colors";

/** Avatar color picker shared by New bot and Edit bot. An empty value means "automatic". */
export function ColorSwatches(props: {
  value: string;
  label: string;
  autoLabel?: string;
  onChange: (color: string) => void;
}) {
  const current = props.value.toLowerCase();
  const swatches =
    !current || AVATAR_SWATCHES.some((swatch) => swatch.color === current)
      ? AVATAR_SWATCHES
      : [{ id: "current", color: current }, ...AVATAR_SWATCHES];
  return (
    <div className="swatches" role="listbox" aria-label={props.label}>
      {props.autoLabel ? (
        <button
          type="button"
          role="option"
          aria-label={props.autoLabel}
          title={props.autoLabel}
          aria-selected={!current}
          data-testid="swatch-auto"
          className={!current ? "swatch auto selected" : "swatch auto"}
          onClick={() => props.onChange("")}
        />
      ) : null}
      {swatches.map((swatch) => (
        <button
          key={swatch.id}
          type="button"
          role="option"
          aria-label={swatch.id}
          aria-selected={current === swatch.color}
          data-testid={`swatch-${swatch.id}`}
          className={current === swatch.color ? "swatch selected" : "swatch"}
          style={{ background: swatch.color }}
          onClick={() => props.onChange(swatch.color)}
        />
      ))}
    </div>
  );
}
