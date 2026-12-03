import { ConditionEditor } from "../shared/ConditionEditor";

type Config = Record<string, unknown>;

export default function IfSettings({ config, onChange }: {
  config: Config;
  onChange: (patch: Config) => void;
}) {
  return <ConditionEditor config={config} onChange={onChange} />;
}
