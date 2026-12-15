import React from 'react'
import { ArrowRight, Loader2, Pencil, Trash2, X } from 'lucide-react'
import { IconButton } from './ui'

type ActionIconButtonProps = {
  onClick: React.MouseEventHandler<HTMLButtonElement>
  label?: string
  disabled?: boolean
  isLoading?: boolean
  className?: string
}

const actionProps = ({ onClick, label, disabled, isLoading, className }: ActionIconButtonProps & { label: string }) => ({
  onClick,
  disabled: disabled || isLoading,
  title: label,
  'aria-label': label,
  className,
  variant: 'glass' as const,
})

export const EditButton = (props: ActionIconButtonProps) => (
  <IconButton {...actionProps({ ...props, label: props.label ?? 'Edit' })} color="primary">
    <Pencil className="h-5 w-5" aria-hidden="true" />
  </IconButton>
)

export const DeleteButton = (props: ActionIconButtonProps) => (
  <IconButton {...actionProps({ ...props, label: props.label ?? 'Delete' })} color="danger">
    {props.isLoading
      ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
      : <Trash2 className="h-5 w-5" aria-hidden="true" />}
  </IconButton>
)

export const OpenButton = (props: ActionIconButtonProps) => (
  <IconButton {...actionProps({ ...props, label: props.label ?? 'Open' })} color="primary">
    <ArrowRight className="h-5 w-5" aria-hidden="true" />
  </IconButton>
)

export const RemoveButton = (props: ActionIconButtonProps) => (
  <IconButton {...actionProps({ ...props, label: props.label ?? 'Remove' })} color="danger">
    <X className="h-5 w-5" aria-hidden="true" />
  </IconButton>
)
