import { groupModels } from "../bots/edit-dialog";

export type ModelOption = { id: string; label: string; provider?: string };

/**
 * One model list for the header picker and Edit bot: grouped by provider when
 * the catalog has providers, a check mark on the current one, same styling.
 */
export function ModelList(props: {
  models: ModelOption[];
  selected: string;
  label: string;
  testIdPrefix: string;
  onPick: (model: ModelOption) => void;
}) {
  const grouped = props.models.some((model) => model.provider?.trim());
  const groups = grouped
    ? groupModels(props.models.map((model) => ({ ...model, provider: model.provider ?? "" })))
    : [{ provider: "", models: props.models.map((model) => ({ ...model, provider: "" })) }];
  return (
    <div className="model-list" role="listbox" aria-label={props.label}>
      {groups.map((group) => (
        <div
          key={group.provider || "all"}
          className="model-group"
          role="group"
          aria-label={group.provider || undefined}
          data-testid={group.provider ? `model-provider-${group.provider}` : undefined}
        >
          {group.provider ? <p>{group.provider}</p> : null}
          {group.models.map((item) => {
            const selected = item.id === props.selected;
            return (
              <button
                key={item.id}
                type="button"
                role="option"
                aria-selected={selected}
                data-testid={`${props.testIdPrefix}${item.id}`}
                className={selected ? "selected" : ""}
                onClick={() => props.onPick(item)}
              >
                <span>{item.label}</span>
                {selected ? (
                  <span className="model-check" aria-hidden="true">
                    ✓
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
}
