import type { InputHTMLAttributes } from "react";
import "./checkbox.css";

type CheckboxProps = Omit<InputHTMLAttributes<HTMLInputElement>, "type">;

export default function Checkbox({ className, ...props }: CheckboxProps) {
  return <input {...props} type="checkbox" className={`overdrive-checkbox${className ? ` ${className}` : ""}`} />;
}
