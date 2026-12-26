import { cx } from '../lib/cx.js';

export function Skeleton({ className }) {
  return <span aria-hidden="true" className={cx('skeleton block', className)} />;
}
