type Props = {
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
  scope?: string;
};

export function SpoilerOption({checked, disabled, onChange, scope = '只参考所选句及之前的正文'}: Props) {
  return <label className="spoiler-option" title={scope}>
    <input type="checkbox" checked={checked} disabled={disabled} aria-description={scope} onChange={event => onChange(event.target.checked)}/>
    <span>防剧透模式</span>
  </label>;
}
