import { lazy, Suspense } from 'react';
import type { JSX } from 'react';
import { Route, Routes } from 'react-router-dom';
import { LoadingScreen } from './components/LoadingScreen.js';
import { ProtectedRoute } from './auth/ProtectedRoute.js';
import { StudentLayout } from './layouts/StudentLayout.js';
import { TeacherLayout } from './layouts/TeacherLayout.js';
import { AdminLayout } from './layouts/AdminLayout.js';
import { ChangePasswordPage } from './pages/ChangePasswordPage.js';
import { LoginPage } from './pages/LoginPage.js';
import { NotFoundPage } from './pages/NotFoundPage.js';
import { ProfilePage } from './pages/ProfilePage.js';
import { SetPasswordPage } from './pages/SetPasswordPage.js';
import { StudentCoursePage } from './pages/StudentCoursePage.js';
import { StudentHomePage } from './pages/StudentHomePage.js';
import { StudentLessonPage } from './pages/StudentLessonPage.js';
import { AdminHomePage } from './pages/admin/AdminHomePage.js';
import { CourseStudentsPage } from './pages/admin/CourseStudentsPage.js';
import { CoursesPage } from './pages/admin/CoursesPage.js';
import { StudentsPage } from './pages/admin/StudentsPage.js';
import { TeachersPage } from './pages/admin/TeachersPage.js';
import { CourseLiveClassesPage } from './pages/live-classes/CourseLiveClassesPage.js';
import { StudentLiveClassesPage } from './pages/live-classes/StudentLiveClassesPage.js';
import { ChapterLessonsPage } from './pages/syllabus/ChapterLessonsPage.js';
import { CourseContentPage } from './pages/syllabus/CourseContentPage.js';
import { LessonEditorPage } from './pages/syllabus/LessonEditorPage.js';
import { SubjectChaptersPage } from './pages/syllabus/SubjectChaptersPage.js';
import { CourseRosterPage } from './pages/teacher/CourseRosterPage.js';
import { TeacherHomePage } from './pages/teacher/TeacherHomePage.js';

// Only loaded for a class: the video code is as large as the rest of the app's own.
const LiveCallPage = lazy(async () => ({
  default: (await import('./pages/live-classes/call/LiveCallPage.js')).LiveCallPage,
}));
const liveCall = (
  <Suspense fallback={<LoadingScreen />}>
    <LiveCallPage />
  </Suspense>
);

/**
 * Route table for the whole app.
 *
 * - `/login` and `/set-password` (F-109, reached from an admin-issued link)
 *   are the public routes.
 * - Each role area sits behind <ProtectedRoute> with an explicit `allow`
 *   list, then its layout shell, then the area's pages. Every area has its
 *   own `account/password` page (F-108). A live call has no layout: it fills
 *   the screen.
 */
export function AppRoutes(): JSX.Element {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/set-password" element={<SetPasswordPage />} />

      <Route element={<ProtectedRoute allow={['student']} />}>
        <Route path="/live-classes/:liveClassId/call" element={liveCall} />
        <Route path="/" element={<StudentLayout />}>
          <Route index element={<StudentHomePage />} />
          <Route path="courses/:courseId" element={<StudentCoursePage />} />
          <Route path="lessons/:lessonId" element={<StudentLessonPage />} />
          <Route path="live-classes" element={<StudentLiveClassesPage />} />
          <Route path="profile" element={<ProfilePage />} />
          <Route path="account/password" element={<ChangePasswordPage />} />
        </Route>
      </Route>

      <Route element={<ProtectedRoute allow={['teacher']} />}>
        <Route path="/teacher/courses/:id/live-classes/:liveClassId/call" element={liveCall} />
        <Route path="/teacher" element={<TeacherLayout />}>
          <Route index element={<TeacherHomePage />} />
          <Route path="profile" element={<ProfilePage />} />
          <Route path="courses/:id/students" element={<CourseRosterPage />} />
          <Route path="courses/:id/content" element={<CourseContentPage />} />
          <Route path="courses/:id/live-classes" element={<CourseLiveClassesPage />} />
          <Route path="subjects/:subjectId/chapters" element={<SubjectChaptersPage />} />
          <Route path="chapters/:chapterId/lessons" element={<ChapterLessonsPage />} />
          <Route path="chapters/:chapterId/lessons/:lessonId" element={<LessonEditorPage />} />
          <Route path="account/password" element={<ChangePasswordPage />} />
        </Route>
      </Route>

      <Route element={<ProtectedRoute allow={['admin']} />}>
        <Route path="/admin/courses/:id/live-classes/:liveClassId/call" element={liveCall} />
        <Route path="/admin" element={<AdminLayout />}>
          <Route index element={<AdminHomePage />} />
          <Route path="students" element={<StudentsPage />} />
          <Route path="teachers" element={<TeachersPage />} />
          <Route path="courses" element={<CoursesPage />} />
          <Route path="courses/:id/students" element={<CourseStudentsPage />} />
          <Route path="courses/:id/content" element={<CourseContentPage />} />
          <Route path="courses/:id/live-classes" element={<CourseLiveClassesPage />} />
          <Route path="subjects/:subjectId/chapters" element={<SubjectChaptersPage />} />
          <Route path="chapters/:chapterId/lessons" element={<ChapterLessonsPage />} />
          <Route path="chapters/:chapterId/lessons/:lessonId" element={<LessonEditorPage />} />
          <Route path="account/password" element={<ChangePasswordPage />} />
        </Route>
      </Route>

      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}
