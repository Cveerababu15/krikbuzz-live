// Joins class names, skipping falsy values: cx('a', isOn && 'b').
export function cx(...classNames) {
  return classNames.filter(Boolean).join(' ');
}
