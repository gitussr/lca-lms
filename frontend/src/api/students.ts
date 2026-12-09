/** Admin student management (F-201): the shared account API for `student`. */
import { accountListPath, createAccountsApi, type AccountQuery } from './accounts.js';

export type {
  ManagedAccount as Student,
  AccountInput as StudentInput,
  AccountPage as StudentPage,
  AccountQuery as StudentQuery,
} from './accounts.js';

export const studentListPath = (query: AccountQuery): string => accountListPath('student', query);

export const studentsApi = createAccountsApi('student');
