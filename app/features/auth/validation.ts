// 字段级校验只在客户端做「提交前拦截」，服务端仍是唯一裁决者（03-frontend §1）；
// 这里给出的文案对应 04-uiux §3.4「注册字段不合规：按字段给出具体原因」。
export const MIN_PASSWORD_LENGTH = 12;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface FieldErrors {
  email?: string | undefined;
  password?: string | undefined;
  display_name?: string | undefined;
}

export interface LoginInput {
  email: string;
  password: string;
}

export interface RegisterInput extends LoginInput {
  display_name: string;
}

const emailError = (email: string): string | undefined =>
  EMAIL_PATTERN.test(email.trim()) ? undefined : "请输入有效的邮箱地址";

const passwordError = (password: string): string | undefined =>
  password.length >= MIN_PASSWORD_LENGTH ? undefined : `密码需 ${MIN_PASSWORD_LENGTH} 位以上`;

export const validateLogin = (input: LoginInput): FieldErrors => {
  const errors: FieldErrors = {};
  const email = emailError(input.email);
  const password = passwordError(input.password);
  if (email !== undefined) errors.email = email;
  if (password !== undefined) errors.password = password;
  return errors;
};

export const validateRegister = (input: RegisterInput): FieldErrors => {
  const errors = validateLogin(input);
  if (input.display_name.trim().length === 0) {
    errors.display_name = "请填写显示名称";
  }
  return errors;
};

export const hasFieldErrors = (errors: FieldErrors): boolean =>
  errors.email !== undefined || errors.password !== undefined || errors.display_name !== undefined;
