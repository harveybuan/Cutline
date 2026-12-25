// Material text fields that report to react-hook-form.
import type { FormEventHandler, ReactNode } from 'react';
import type { TextFieldProps } from '@mui/material/TextField';
import type { FieldValues, UseFormReturn } from 'react-hook-form';

import { useController, FormProvider } from 'react-hook-form';

import TextField from '@mui/material/TextField';

export function Form<T extends FieldValues>({
  methods,
  onSubmit,
  children,
}: {
  methods: UseFormReturn<T>;
  onSubmit?: FormEventHandler<HTMLFormElement>;
  children: ReactNode;
}) {
  return (
    <FormProvider {...methods}>
      <form
        noValidate
        autoComplete="off"
        onSubmit={onSubmit ?? ((event) => event.preventDefault())}
      >
        {children}
      </form>
    </FormProvider>
  );
}

/** A field of the form around it. Pass `select` and menu items for a list of choices. */
export function FormField({
  name,
  helperText,
  onChange,
  onBlur,
  ...other
}: Omit<TextFieldProps, 'name'> & { name: string }) {
  const { field, fieldState } = useController({ name });
  return (
    <TextField
      fullWidth
      {...other}
      name={field.name}
      value={field.value ?? ''}
      inputRef={field.ref}
      onChange={(event) => {
        field.onChange(event);
        onChange?.(event);
      }}
      onBlur={(event) => {
        field.onBlur();
        onBlur?.(event);
      }}
      error={!!fieldState.error}
      helperText={fieldState.error?.message ?? helperText}
    />
  );
}
