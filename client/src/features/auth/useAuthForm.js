import { useRef, useState } from 'react';
import { mapServerDetails } from './authValidation.js';

// Shared form state for login and signup: values, field errors, a form-level
// error, submission, and focusing the first invalid field.
export function useAuthForm({ initialValues, validate, fields, submit, mapError }) {
  const [values, setValues] = useState(initialValues);
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const fieldRefs = useRef({});

  const focusFirstError = (fieldErrors) => {
    const first = fields.find((name) => fieldErrors[name]);
    if (first) fieldRefs.current[first]?.focus();
  };

  const bind = (name) => ({
    name,
    value: values[name],
    error: errors[name],
    ref: (element) => {
      fieldRefs.current[name] = element;
    },
    onChange: (event) => {
      const { value } = event.target;
      setValues((current) => ({ ...current, [name]: value }));
      if (errors[name]) setErrors((current) => ({ ...current, [name]: undefined }));
    },
  });

  const onSubmit = async (event) => {
    event.preventDefault();
    if (submitting) return;
    setFormError(null);
    const clientErrors = validate(values);
    if (Object.keys(clientErrors).length > 0) {
      setErrors(clientErrors);
      focusFirstError(clientErrors);
      return;
    }
    setErrors({});
    setSubmitting(true);
    try {
      await submit(values);
    } catch (error) {
      const custom = mapError?.(error);
      if (custom?.fieldErrors || custom?.formError) {
        setErrors(custom.fieldErrors ?? {});
        setFormError(custom.formError ?? null);
        focusFirstError(custom.fieldErrors ?? {});
      } else if (error?.status === 400 && error.details?.length) {
        const { fieldErrors, other } = mapServerDetails(error.details, fields);
        setErrors(fieldErrors);
        setFormError(other.length ? other.join('. ') : null);
        focusFirstError(fieldErrors);
      } else {
        setFormError(error?.message ?? 'Something went wrong. Please try again.');
      }
      setSubmitting(false);
    }
  };

  return { values, errors, formError, submitting, bind, onSubmit };
}
