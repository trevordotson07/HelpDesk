import { visibleTicketFormFields, type TicketFormField } from "./ticket-forms.js";

export function FormFieldInputs({
  fields,
  values,
  onChange,
  hiddenKeys = [],
}: {
  fields: TicketFormField[];
  values: Record<string, string>;
  onChange: (key: string, value: string) => void;
  hiddenKeys?: string[];
}) {
  const visibleFields = visibleTicketFormFields(fields, values);
  if (visibleFields.length === 0) return null;

  function changeField(key: string, value: string) {
    const nextValues = { ...values, [key]: value };
    const visibleKeys = new Set(visibleTicketFormFields(fields, nextValues).map((field) => field.key));
    onChange(key, value);
    for (const field of fields) {
      if (!visibleKeys.has(field.key) && nextValues[field.key]) onChange(field.key, "");
    }
  }

  return <div className="equipment-fields ticket-custom-fields">
    {visibleFields.filter((field) => !hiddenKeys.includes(field.key)).map((field) => <label className="form-field" key={field.key}>
      <span>{field.label}{field.required && <> <b>*</b></>}</span>
      {field.type === "textarea" ? <textarea
        required={field.required}
        rows={3}
        maxLength={field.maxLength}
        value={values[field.key] ?? ""}
        onChange={(event) => changeField(field.key, event.target.value)}
      /> : field.type === "select" ? <select
        required={field.required}
        value={values[field.key] ?? ""}
        onChange={(event) => changeField(field.key, event.target.value)}
      >
        <option value="">Choose an option</option>
        {(field.options ?? []).map((option) => <option key={option} value={option}>{option}</option>)}
      </select> : <input
        type={field.type === "number" ? "number" : field.type === "date" ? "date" : "text"}
        step={field.type === "number" ? "any" : undefined}
        required={field.required}
        maxLength={field.type === "text" ? field.maxLength : undefined}
        min={field.type === "number" ? field.min : undefined}
        max={field.type === "number" ? field.max : undefined}
        value={values[field.key] ?? ""}
        onChange={(event) => changeField(field.key, event.target.value)}
      />}
      {field.helpText && <small>{field.helpText}</small>}
    </label>)}
  </div>;
}
