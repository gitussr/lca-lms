/** Admin teacher management (F-202): the shared account API for `teacher`. */
import { accountListPath, createAccountsApi, type AccountQuery } from './accounts.js';

export type {
  ManagedAccount as Teacher,
  AccountInput as TeacherInput,
  AccountPage as TeacherPage,
  AccountQuery as TeacherQuery,
} from './accounts.js';

export const teacherListPath = (query: AccountQuery): string => accountListPath('teacher', query);

export const teachersApi = createAccountsApi('teacher');
