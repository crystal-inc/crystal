import {
  AnimatePresence,
  motion,
  useIsPresent,
  useReducedMotion,
} from 'framer-motion';
import { AuthTextField } from '@/features/auth/components/AuthScreenFrame';

export function InlineOtherField({
  visible,
  label,
  placeholder,
  value,
  onChange,
  disabled,
}: {
  readonly visible: boolean;
  readonly label: string;
  readonly placeholder: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly disabled: boolean;
}) {
  const reduceMotion = useReducedMotion();
  return (
    <AnimatePresence initial={false}>
      {visible ? (
        <motion.div
          key='other'
          initial={{ height: 0, opacity: 0, y: reduceMotion ? 0 : -4 }}
          animate={{ height: 'auto', opacity: 1, y: 0 }}
          exit={{ height: 0, opacity: 0, y: 0 }}
          transition={{
            duration: reduceMotion ? 0 : 0.2,
            ease: [0.22, 1, 0.36, 1],
          }}
          className='overflow-hidden'
        >
          <OtherInput
            label={label}
            placeholder={placeholder}
            value={value}
            onChange={onChange}
            disabled={disabled}
          />
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}

function focusOtherInput(input: HTMLInputElement | null) {
  input?.focus({ preventScroll: true });
}

function OtherInput(
  props: Omit<Parameters<typeof InlineOtherField>[0], 'visible'>,
) {
  const isPresent = useIsPresent();
  return (
    <div className='px-0.5 pt-3 pb-0.5' inert={!isPresent}>
      <AuthTextField
        {...props}
        ref={focusOtherInput}
        disabled={props.disabled || !isPresent}
        required={false}
        maxLength={500}
      />
    </div>
  );
}
