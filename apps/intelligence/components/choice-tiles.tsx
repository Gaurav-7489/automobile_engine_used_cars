"use client";

import type { IconName } from "./icons";
import { Icon } from "./icons";

/**
 * A small set of choices shown as tiles with a picture each (fuel, gearbox), instead of a dropdown of words. Works with the
 * keyboard as a radio group, and the picture is decorative: every tile still carries its name.
 */
export function ChoiceTiles<T extends string>({ id, label, value, options, onChange, required, error, help }: {
  id: string; label: string; value: T | ""; options: readonly { value: T; label: string; icon: IconName }[];
  onChange: (value: T) => void; required?: boolean; error?: string; help?: string;
}) {
  return (
    <div className="field choice-field" role="radiogroup" aria-labelledby={`${id}-label`} aria-invalid={error ? true : undefined}>
      <span id={`${id}-label`} className="choice-label">{label}{required ? <span className="req" aria-hidden="true"> *</span> : null}{required ? <span className="sr-only"> (required)</span> : null}</span>
      <div className="choice-tiles">
        {options.map((o) => {
          const on = value === o.value;
          return (
            <label key={o.value} className={`choice-tile${on ? " is-on" : ""}`}>
              <input type="radio" name={id} value={o.value} checked={on} onChange={() => onChange(o.value)} className="sr-only" />
              <Icon name={o.icon} size={20} aria-hidden="true" />
              <span>{o.label}</span>
            </label>
          );
        })}
      </div>
      {help ? <div className="help">{help}</div> : null}
      {error ? <div className="field-error" role="alert">{error}</div> : null}
    </div>
  );
}
