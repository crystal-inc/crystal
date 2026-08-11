/** Neutral gray-white transparency pattern shared by previews and alpha UI. */
export const CHECKERBOARD_STYLE = {
  backgroundColor: 'rgb(255, 255, 255)',
  backgroundImage:
    'linear-gradient(45deg, rgb(217, 217, 217) 25%, transparent 25%, transparent 75%, rgb(217, 217, 217) 75%), ' +
    'linear-gradient(45deg, rgb(217, 217, 217) 25%, transparent 25%, transparent 75%, rgb(217, 217, 217) 75%)',
  backgroundSize: '8px 8px',
  backgroundPosition: '0 0, 4px 4px',
} as const;
