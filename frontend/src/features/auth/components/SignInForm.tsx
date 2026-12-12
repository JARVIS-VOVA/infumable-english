import { Form, Field } from 'react-final-form'
import { FORM_ERROR } from 'final-form'
import { useNavigate, useLocation, Link } from 'react-router-dom'
import toast from 'react-hot-toast'
import { useLogin } from '../api/login'
import { composeValidators, required, email, minLengthPassword } from 'src/helpers/validations/fieldLevelValidation'
import { Button, Card, Input } from 'src/features/shared/components/ui'
import { getApiErrorMessage } from 'src/lib/apiError'
import { getPushReviewReturnPath, getReturnPath } from 'src/lib/returnPath'

type SignInFormValues = { email: string; password: string }

const SignInForm = () => {
  const navigate = useNavigate()
  const location = useLocation()
  const loginMutation = useLogin()
  const pushReview = getPushReviewReturnPath(location.search)

  const onSubmit = async (values: SignInFormValues) => {
    try {
      await loginMutation.mutateAsync({ session: { ...values, email: values.email.trim() } })
      toast.success('Welcome back')
      navigate(getReturnPath(location.state, location.search), { replace: true })
    } catch (error) {
      return { [FORM_ERROR]: getApiErrorMessage(error, 'Could not sign in. Please try again.') }
    }
  }

  return (
    <div className="max-w-md mx-auto">
      <Card padding="lg">
        <p className="mb-6 text-slate-600 dark:text-slate-300">
          {pushReview ? 'Sign in to answer this review.' : 'Continue building your vocabulary.'}
        </p>
        <Form<SignInFormValues>
          onSubmit={onSubmit}
          render={({ handleSubmit, submitting, hasValidationErrors, submitError, dirtySinceLastSubmit }) => (
            <form onSubmit={handleSubmit} className="space-y-5">
              <Field name="email" validate={composeValidators(required, email)}>
                {({ input, meta }) => <Input {...input} type="email" autoComplete="username" label="Email" placeholder="you@example.com" error={meta.touched && meta.error} fullWidth />}
              </Field>
              <Field name="password" validate={composeValidators(required, minLengthPassword)}>
                {({ input, meta }) => <Input {...input} type="password" autoComplete="current-password" label="Password" error={meta.touched && meta.error} fullWidth />}
              </Field>
              {submitError && !dirtySinceLastSubmit && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{submitError}</p>}
              <Button type="submit" disabled={hasValidationErrors} isLoading={submitting} fullWidth>{submitting ? 'Signing in…' : 'Sign in'}</Button>
              <p className="text-sm text-center text-slate-600 dark:text-slate-400">
                New here? <Link to="/signup" state={pushReview ? { from: pushReview } : location.state} className="font-semibold text-primary-700 dark:text-primary-300 hover:underline">Create an account</Link>
              </p>
            </form>
          )}
        />
      </Card>
    </div>
  )
}

export default SignInForm
