import { Form, Field } from 'react-final-form'
import { FORM_ERROR } from 'final-form'
import { useNavigate, Link } from 'react-router-dom'
import toast from 'react-hot-toast'
import { useSignup } from '../api/signup'
import type { SignupDTO } from '../types'
import { composeValidators, required, email, minLengthPassword, passwordsMatch } from 'src/helpers/validations/fieldLevelValidation'
import { Button, Card, Input } from 'src/features/shared/components/ui'
import { getApiErrorMessage } from 'src/lib/apiError'

const SignUpForm = () => {
  const navigate = useNavigate()
  const signupMutation = useSignup()
  const onSubmit = async (values: SignupDTO) => {
    try {
      await signupMutation.mutateAsync({ ...values, email: values.email.trim(), username: values.username.trim() })
      toast.success('Your account is ready')
      navigate('/terms', { replace: true })
    } catch (error) {
      return { [FORM_ERROR]: getApiErrorMessage(error, 'Could not create your account. Please try again.') }
    }
  }

  return (
    <div className="max-w-md mx-auto">
      <Card padding="lg">
        <p className="mb-6 text-slate-600 dark:text-slate-300">Save words, organise sources and practise at your own pace.</p>
        <Form<SignupDTO>
          onSubmit={onSubmit}
          render={({ handleSubmit, submitting, hasValidationErrors, submitError, dirtySinceLastSubmit }) => (
            <form onSubmit={handleSubmit} className="space-y-5">
              <Field name="email" validate={composeValidators(required, email)}>
                {({ input, meta }) => <Input {...input} type="email" autoComplete="username" label="Email" error={meta.touched && meta.error} fullWidth />}
              </Field>
              <Field name="username" validate={required}>
                {({ input, meta }) => <Input {...input} autoComplete="nickname" label="Username" error={meta.touched && meta.error} fullWidth />}
              </Field>
              <Field name="password" validate={composeValidators(required, minLengthPassword)}>
                {({ input, meta }) => <Input {...input} type="password" autoComplete="new-password" label="Password" error={meta.touched && meta.error} helperText="At least 6 characters" fullWidth />}
              </Field>
              <Field name="passwordConfirmation" validate={composeValidators(required, minLengthPassword, passwordsMatch)}>
                {({ input, meta }) => <Input {...input} type="password" autoComplete="new-password" label="Confirm password" error={meta.touched && meta.error} fullWidth />}
              </Field>
              {submitError && !dirtySinceLastSubmit && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{submitError}</p>}
              <Button type="submit" disabled={hasValidationErrors} isLoading={submitting} fullWidth>{submitting ? 'Creating account…' : 'Create account'}</Button>
              <p className="text-sm text-center text-slate-600 dark:text-slate-400">
                Already have an account? <Link to="/login" className="font-semibold text-primary-700 dark:text-primary-300 hover:underline">Sign in</Link>
              </p>
            </form>
          )}
        />
      </Card>
    </div>
  )
}

export default SignUpForm
