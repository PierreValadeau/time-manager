import type { ComponentPropsWithRef } from 'react';

type BaseProps = ComponentPropsWithRef<'button'> & {
  // Blocks clicks and announces the button as busy while a request runs
  loading?: boolean;
  block?: boolean;
};

// An icon button has no visible text, so its accessible name is mandatory
export type ButtonProps =
  | (BaseProps & { variant?: 'primary' | 'secondary' | 'ghost' })
  | (BaseProps & { variant: 'icon'; 'aria-label': string });

function Button({
  variant = 'primary',
  loading = false,
  block = false,
  type = 'button',
  disabled,
  'aria-disabled': ariaDisabled,
  className,
  children,
  onClick,
  ...rest
}: ButtonProps) {
  const classes = ['btn', `btn-${variant}`, block && 'btn-block', className].filter(Boolean).join(' ');

  const inactive = loading || ariaDisabled === true || ariaDisabled === 'true';

  return (
    <button
      {...rest}
      type={type}
      className={classes}
      disabled={disabled}
      // aria-disabled rather than disabled: the button keeps keyboard focus
      aria-disabled={inactive || undefined}
      aria-busy={loading || undefined}
      onClick={inactive ? (event) => event.preventDefault() : onClick}
    >
      {children}
    </button>
  );
}

export default Button;
