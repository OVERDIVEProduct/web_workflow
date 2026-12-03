import { ConditionEditor } from "../shared/ConditionEditor";

type Config = Record<string, unknown>;

export default function FilterSettings({ config, onChange }: {
  config: Config;
  onChange: (patch: Config) => void;
}) {
  return <ConditionEditor config={config} onChange={onChange} />;
}
