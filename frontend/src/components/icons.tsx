import { createSvgIcon } from '@mui/material/utils';

// Paths from Google's Material Icons (Apache-2.0). Inlined instead of pulling in
// the whole @mui/icons-material package for a handful of glyphs.

export const VisibilityIcon = createSvgIcon(
  <path d="M12 4.5C7 4.5 2.73 7.61 1 12c1.73 4.39 6 7.5 11 7.5s9.27-3.11 11-7.5c-1.73-4.39-6-7.5-11-7.5M12 17c-2.76 0-5-2.24-5-5s2.24-5 5-5 5 2.24 5 5-2.24 5-5 5m0-8c-1.66 0-3 1.34-3 3s1.34 3 3 3 3-1.34 3-3-1.34-3-3-3" />,
  'Visibility',
);

export const VisibilityOffIcon = createSvgIcon(
  <path d="M12 7c2.76 0 5 2.24 5 5 0 .65-.13 1.26-.36 1.83l2.92 2.92c1.51-1.26 2.7-2.89 3.43-4.75-1.73-4.39-6-7.5-11-7.5-1.4 0-2.74.25-3.98.7l2.16 2.16C10.74 7.13 11.35 7 12 7M2 4.27l2.28 2.28.46.46C3.08 8.3 1.78 10.02 1 12c1.73 4.39 6 7.5 11 7.5 1.55 0 3.03-.3 4.38-.84l.42.42L19.73 22 21 20.73 3.27 3zM7.53 9.8l1.55 1.55c-.05.21-.08.43-.08.65 0 1.66 1.34 3 3 3 .22 0 .44-.03.65-.08l1.55 1.55c-.67.33-1.41.53-2.2.53-2.76 0-5-2.24-5-5 0-.79.2-1.53.53-2.2m4.31-.78 3.15 3.15.02-.16c0-1.66-1.34-3-3-3z" />,
  'VisibilityOff',
);

/** Outline icons drawn for this app: 24px grid, 1.75px round strokes. */
const outline = (d: string, name: string) =>
  createSvgIcon(
    <path
      d={d}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
    />,
    name,
  );

export const HomeIcon = outline(
  'M4 10.5 12 4l8 6.5V19a1 1 0 0 1-1 1h-4.5v-5.5h-5V20H5a1 1 0 0 1-1-1z',
  'Home',
);
export const StudentsIcon = outline(
  'M9 11.5a3.25 3.25 0 1 0 0-6.5 3.25 3.25 0 0 0 0 6.5M3 19c.4-2.9 2.8-4.5 6-4.5s5.6 1.6 6 4.5M15.5 5.3a3.25 3.25 0 0 1 0 5.9M17.5 14.9c2 .6 3.2 2 3.5 4.1',
  'Students',
);
export const TeacherIcon = outline(
  'M4 5h16v10h-6M4 5v6M8.5 12.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4M4 19.5c.3-2.5 2-4 4.5-4s4.2 1.5 4.5 4',
  'Teacher',
);
export const CourseIcon = outline(
  'M12 6.5C10.5 5.3 8.3 4.8 4 5v13c4.3-.2 6.5.3 8 1.5 1.5-1.2 3.7-1.7 8-1.5V5c-4.3-.2-6.5.3-8 1.5m0 0v13',
  'Course',
);
export const LiveIcon = outline(
  'M4.5 6.5h9A1.5 1.5 0 0 1 15 8v8a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 3 16V8a1.5 1.5 0 0 1 1.5-1.5M15 10.8l6-3.3v9l-6-3.3',
  'Live',
);
export const PersonIcon = outline(
  'M12 11.5a3.75 3.75 0 1 0 0-7.5 3.75 3.75 0 0 0 0 7.5M5 20c.5-3.3 3.2-5 7-5s6.5 1.7 7 5',
  'Person',
);
export const EnrollIcon = outline(
  'M12 20.5a8.5 8.5 0 1 0 0-17 8.5 8.5 0 0 0 0 17m-3.7-8.3 2.6 2.6 4.9-5.3',
  'Enroll',
);
export const ArrowIcon = outline('M4.5 12h15m-5.5-5.5 5.5 5.5-5.5 5.5', 'Arrow');
export const MoreIcon = createSvgIcon(
  <path d="M5.5 13.6a1.6 1.6 0 1 0 0-3.2 1.6 1.6 0 0 0 0 3.2m6.5 0a1.6 1.6 0 1 0 0-3.2 1.6 1.6 0 0 0 0 3.2m6.5 0a1.6 1.6 0 1 0 0-3.2 1.6 1.6 0 0 0 0 3.2" />,
  'More',
);
export const ArrowUpIcon = outline('M12 19.5v-15M6.5 10 12 4.5l5.5 5.5', 'ArrowUp');
export const ArrowDownIcon = outline('M12 4.5v15M6.5 14l5.5 5.5 5.5-5.5', 'ArrowDown');
export const EditIcon = outline('M4.5 19.5l1-4L16 5l3 3L8.5 18.5zM13.5 7.5l3 3', 'Edit');
export const DeleteIcon = outline(
  'M5 7h14M9.5 7V4.5h5V7M6.5 7l.8 12.5h9.4L17.5 7M10.3 10.5v5.5M13.7 10.5v5.5',
  'Delete',
);
export const MicIcon = outline(
  'M12 14.5a3 3 0 0 0 3-3v-5a3 3 0 0 0-6 0v5a3 3 0 0 0 3 3M6 11.5a6 6 0 0 0 12 0M12 17.5v3',
  'Mic',
);
export const MicOffIcon = outline(
  'M4 4l16 16M15 10V6.5a3 3 0 0 0-5.7-1.3M9 9v2.5a3 3 0 0 0 4.6 2.5M6 11.5a6 6 0 0 0 9.5 4.9M18 11.5a6 6 0 0 1-.4 2.1M12 17.5v3',
  'MicOff',
);
export const CameraIcon = LiveIcon;
export const CameraOffIcon = outline(
  'M4 4l16 16M9.5 6.5h4A1.5 1.5 0 0 1 15 8v4m0 3.5v.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 3 16V8a1.5 1.5 0 0 1 1.5-1.5h2M15 10.8l6-3.3v9',
  'CameraOff',
);
export const ScreenIcon = outline(
  'M4.5 5h15A1.5 1.5 0 0 1 21 6.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 15.5v-9A1.5 1.5 0 0 1 4.5 5M9 20.5h6M12 14V8.5m-2.5 2.3L12 8.3l2.5 2.5',
  'Screen',
);
export const HandIcon = outline(
  'M8 12V6.2a1.3 1.3 0 0 1 2.6 0V11m0-1V4.8a1.3 1.3 0 0 1 2.6 0V11m0-5a1.3 1.3 0 0 1 2.6 0v6m0-3.5a1.3 1.3 0 0 1 2.6 0V15a6 6 0 0 1-6 6h-.8a6 6 0 0 1-4.8-2.4l-3-4a1.4 1.4 0 0 1 2.1-1.8L8 14.5V12',
  'Hand',
);
export const ChatIcon = outline(
  'M5.5 5h13A1.5 1.5 0 0 1 20 6.5v8a1.5 1.5 0 0 1-1.5 1.5H11l-4.5 4v-4h-1A1.5 1.5 0 0 1 4 14.5v-8A1.5 1.5 0 0 1 5.5 5M8 9h8M8 12h5',
  'Chat',
);
