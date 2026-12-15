import { zhCN } from '@clerk/localizations'

export const passwordGuidance = '至少 8 个字符。请避开连续数字、键盘顺序等常见组合，例如 12345678 或 qwerty123。'

const compromisedPasswordMessage = '这个密码曾出现在公开的泄露记录中。请重设密码后继续登录。'

export const clerkLocalization = {
  ...zhCN,
  formFieldAction__forgotPassword: '重设密码',
  formFieldLabel__signOutOfOtherSessions: '同时退出其他设备',
  formFieldInputPlaceholder__signUpPassword: '至少 8 个字符',
  formFieldLabel__newPassword: `新密码。${passwordGuidance}`,
  signIn: {
    ...zhCN.signIn,
    passwordPwned: { title: '当前密码已出现在泄露记录中' },
    passwordCompromised: { title: '当前密码需要重设' },
    passwordUntrusted: { title: '当前密码需要重设' },
    forgotPassword: {
      ...zhCN.signIn?.forgotPassword,
      title: '验证身份以重设密码',
      formTitle: '验证码',
      resendButton: '重新发送验证码',
      subtitle_email: '请输入发送到你邮箱的验证码。',
      subtitle_phone: '请输入发送到你手机的验证码。',
    },
    forgotPasswordAlternativeMethods: {
      ...zhCN.signIn?.forgotPasswordAlternativeMethods,
      title: '重设密码',
      blockButton__resetPassword: '重设密码',
    },
    resetPassword: {
      ...zhCN.signIn?.resetPassword,
      title: '设置新密码',
      formButtonPrimary: '重设密码',
      requiredMessage: '请设置新密码以继续登录。',
      successMessage: '密码已重设，正在登录。',
    },
  },
  taskResetPassword: {
    ...zhCN.taskResetPassword,
    title: '重设密码',
    subtitle: passwordGuidance,
    formButtonPrimary: '重设密码',
    signOut: { actionText: '暂时不重设？', actionLink: '退出登录' },
  },
  unstable__errors: {
    ...zhCN.unstable__errors,
    form_password_compromised__sign_in: '为保护你的账号，请重设密码后继续登录。',
    form_password_pwned__sign_in: compromisedPasswordMessage,
    form_password_untrusted__sign_in: '当前密码可能已泄露。请先使用其他方式验证身份，再重设密码。',
  },
} satisfies typeof zhCN
