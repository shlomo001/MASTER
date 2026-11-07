/** רוחב הפס ביחס למי שעשה הכי הרבה ברשימה (0 עד 100) */
export const share = (value: number, max: number) => (max > 0 ? Math.round((value / max) * 100) : 0);
