export type AuthUser = {
  id: number;
  email: string;
  username: string;
  notificationsEnabled: boolean;
  notificationsPaused: boolean;
  notificationIntervalHours: number;
  notificationAllowedStartHour: number;
  notificationAllowedEndHour: number;
  notificationTimeZone: string;
};

export type Session = {
  authenticated: boolean;
};

export type LoginDTO = {
  session: {
    email: string;
    password: string;
  };
};

export type SignupDTO = {
  email: string;
  username: string;
  password: string;
  passwordConfirmation: string;
};
