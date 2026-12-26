import { Link } from 'react-router';
import { ChakraLoader } from './ChakraLoader.jsx';
import { buttonClasses } from './buttonClasses.js';

export function Button({ variant, size, block, loading = false, loadingLabel, className, children, disabled, type = 'button', ...props }) {
  return (
    <button
      type={type}
      className={buttonClasses({ variant, size, block, className })}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...props}
    >
      {loading ? <ChakraLoader size={16} label={null} /> : null}
      <span>{loading && loadingLabel ? loadingLabel : children}</span>
    </button>
  );
}

export function ButtonLink({ variant, size, block, className, children, ...props }) {
  return (
    <Link className={buttonClasses({ variant, size, block, className })} {...props}>
      {children}
    </Link>
  );
}
