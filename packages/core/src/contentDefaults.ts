/**
 * התוכן ההתחלתי של עמוד הפקודות ושל מדריכי ההדרכה, מתוך NewGamersAdmin (commands-and-trainings.js, 10.11.2026).
 * נכנס פעם אחת בלבד, כשהטבלאות ריקות (seedContent). אחרי זה עורכים רק באתר. נוצר בסקריפט: לא לערוך ידנית.
 */
import type { CommandInput, ParamInput, TrainingSeed } from "./content.js";

export const DEFAULT_COMMANDS: CommandInput[] = [
  {
    "section": "game",
    "rankKey": "helper",
    "group": "תקשורת וטיפול בשחקנים",
    "cmd": "/a {message}",
    "alt": null,
    "description": "שולח הודעה לצ׳אט הפנימי של כל הצוות המחובר (עד 150 תווים)",
    "note": "לפי דרגה אמיתית בלבד — רמת גישה מדיסקורד לא מספיקה",
    "limits": {
      "message": {
        "max": 150
      }
    },
    "options": null
  },
  {
    "section": "game",
    "rankKey": "helper",
    "group": "תקשורת וטיפול בשחקנים",
    "cmd": "/reply {id} {message}",
    "alt": null,
    "description": "עונה לשחקן על שאלה פתוחה ששלח דרך /quest",
    "note": "התשובה חייבת להיות לפחות 5 תווים",
    "limits": {
      "message": {
        "min": 5
      }
    },
    "options": null
  },
  {
    "section": "game",
    "rankKey": "helper",
    "group": "תקשורת וטיפול בשחקנים",
    "cmd": "/follow {id}",
    "alt": null,
    "description": "מצמיד אותך לשחקן ועוקב אחריו. אותה פקודה שוב מפסיקה",
    "note": "כרגע מתחיל לעקוב רק אחרי שחקן בדרגת אדמין ומעלה — על שחקן רגיל הוא מסרב",
    "limits": null,
    "options": null
  },
  {
    "section": "game",
    "rankKey": "helper",
    "group": "תקשורת וטיפול בשחקנים",
    "cmd": "/admin",
    "alt": null,
    "description": "מציג לך את הדרגה האמיתית שלך בשרת",
    "note": null,
    "limits": null,
    "options": null
  },
  {
    "section": "game",
    "rankKey": "helper",
    "group": "ענישה",
    "cmd": "/gag {id} {seconds}",
    "alt": null,
    "description": "חוסם לשחקן את הכתיבה בצ׳אט לזמן שצוין. מוכרז לכל השרת",
    "note": "הזמן בשניות ולא בדקות, וחובה לכתוב אותו. חוסם צ׳אט כתוב — לא קול",
    "limits": null,
    "options": null
  },
  {
    "section": "game",
    "rankKey": "moderator",
    "group": "רפורטים",
    "cmd": "/reports",
    "alt": null,
    "description": "פותח את תור הרפורטים שאף איש צוות עוד לא לקח",
    "note": "שמות השחקנים בתור מוצגים רק להנהלת שרת ומעלה",
    "limits": null,
    "options": null
  },
  {
    "section": "game",
    "rankKey": "moderator",
    "group": "רפורטים",
    "cmd": "/tr {report}",
    "alt": null,
    "description": "לוקח לטיפולך את הרפורט ומשגר אותך לשחקן ששלח אותו",
    "note": "המספר הוא מספר הרפורט מההודעה בצ׳אט — לא ה-ID של השחקן",
    "limits": null,
    "options": null
  },
  {
    "section": "game",
    "rankKey": "moderator",
    "group": "רפורטים",
    "cmd": "/sit {id} {id2?} {id3?}",
    "alt": null,
    "description": "העברת שחקנים לאי סיטים, עד שלושה איידי בכל פעם",
    "note": null,
    "limits": null,
    "options": null
  },
  {
    "section": "game",
    "rankKey": "moderator",
    "group": "ענישה והשתקה",
    "cmd": "/ungag {id}",
    "alt": null,
    "description": "מבטל /gag לשחקן",
    "note": "השתקה של /mute משחררים עם /mute והמילה off בסוף",
    "limits": null,
    "options": null
  },
  {
    "section": "game",
    "rankKey": "moderator",
    "group": "ענישה והשתקה",
    "cmd": "/mute {id} {state?}",
    "alt": null,
    "description": "השתקה מלאה של קול וצ׳אט, בלי הגבלת זמן. בלי on/off מחליף מצב",
    "note": null,
    "limits": null,
    "options": null
  },
  {
    "section": "game",
    "rankKey": "moderator",
    "group": "ענישה והשתקה",
    "cmd": "/kick {id} {reason?}",
    "alt": null,
    "description": "מעיף את השחקן מהשרת. ההודעה מוכרזת לכולם",
    "note": null,
    "limits": null,
    "options": null
  },
  {
    "section": "game",
    "rankKey": "moderator",
    "group": "ענישה והשתקה",
    "cmd": "/freeze {id}",
    "alt": null,
    "description": "מקפיא ומשחרר את השחקן במקומו",
    "note": "להקפיא איש צוות אפשר רק מהנהלת שרת ומעלה",
    "limits": null,
    "options": null
  },
  {
    "section": "game",
    "rankKey": "moderator",
    "group": "ענישה והשתקה",
    "cmd": "/checkjail {id}",
    "alt": null,
    "description": "מציג כמה זמן כלא נשאר לשחקן — כלא אדמין וכלא משטרה, הסיבה ומי נתן",
    "note": null,
    "limits": null,
    "options": null
  },
  {
    "section": "game",
    "rankKey": "moderator",
    "group": "ענישה והשתקה",
    "cmd": "/cs {id} {time} {reason}",
    "alt": null,
    "description": "שליחת שחקן לעבודות שירות",
    "note": null,
    "limits": null,
    "options": null
  },
  {
    "section": "game",
    "rankKey": "moderator",
    "group": "ענישה והשתקה",
    "cmd": "/ecs {id}",
    "alt": null,
    "description": "הורדת עבודות שירות",
    "note": null,
    "limits": null,
    "options": null
  },
  {
    "section": "game",
    "rankKey": "moderator",
    "group": "ענישה והשתקה",
    "cmd": "/jail {id} {time} {reason}",
    "alt": null,
    "description": "שליחת שחקן לאדמין ג׳ייל",
    "note": "מומלץ לעשות את זה דרך הפאנל",
    "limits": null,
    "options": null
  },
  {
    "section": "game",
    "rankKey": "moderator",
    "group": "בדיקות מידע",
    "cmd": "/checktrust {target}",
    "alt": null,
    "description": "מציג את ציון האמון של השחקן. עם steam אפשר לבדוק גם שחקן לא מחובר",
    "note": null,
    "limits": null,
    "options": null
  },
  {
    "section": "game",
    "rankKey": "moderator",
    "group": "בדיקות מידע",
    "cmd": "/checkcs {id}",
    "alt": null,
    "description": "בודק אם השחקן בעבודות שירות: כמה נשאר, מי נתן ולמה",
    "note": null,
    "limits": null,
    "options": null
  },
  {
    "section": "game",
    "rankKey": "moderator",
    "group": "שיגור והחייאה",
    "cmd": "/bring {id}",
    "alt": null,
    "description": "משגר את השחקן אליך",
    "note": null,
    "limits": null,
    "options": null
  },
  {
    "section": "game",
    "rankKey": "moderator",
    "group": "שיגור והחייאה",
    "cmd": "/goto {id}",
    "alt": null,
    "description": "משגר אותך אל השחקן",
    "note": null,
    "limits": null,
    "options": null
  },
  {
    "section": "game",
    "rankKey": "moderator",
    "group": "שיגור והחייאה",
    "cmd": "/back {id?}",
    "alt": null,
    "description": "בלי id מחזיר אותך אחרי /goto. עם id מחזיר את השחקן אחרי /bring",
    "note": null,
    "limits": null,
    "options": null
  },
  {
    "section": "game",
    "rankKey": "moderator",
    "group": "שיגור והחייאה",
    "cmd": "/revive {id} {word}",
    "alt": null,
    "description": "מחייה שחקן",
    "note": "עד הנהלת שרת חובה id וסיבה של מילה אחת. להחייאה עצמית כתוב את ה-ID שלך",
    "limits": {
      "word": {
        "oneWord": true
      }
    },
    "options": null
  },
  {
    "section": "game",
    "rankKey": "moderator",
    "group": "שיגור והחייאה",
    "cmd": "/tpm",
    "alt": null,
    "description": "השתגרות למיקום שסומן במפה",
    "note": null,
    "limits": null,
    "options": null
  },
  {
    "section": "game",
    "rankKey": "moderator",
    "group": "העברת שחקנים",
    "cmd": "/Legion {id}",
    "alt": null,
    "description": "שליחת שחקן לירקון",
    "note": null,
    "limits": null,
    "options": null
  },
  {
    "section": "game",
    "rankKey": "moderator",
    "group": "העברת שחקנים",
    "cmd": "/emst {id}",
    "alt": null,
    "description": "שליחת שחקן לתחנת מד״א",
    "note": null,
    "limits": null,
    "options": null
  },
  {
    "section": "game",
    "rankKey": "moderator",
    "group": "העברת שחקנים",
    "cmd": "/pst {id}",
    "alt": null,
    "description": "שליחת שחקן לתחנת המשטרה",
    "note": null,
    "limits": null,
    "options": null
  },
  {
    "section": "game",
    "rankKey": "admin",
    "group": "תנועה וצפייה",
    "cmd": "/noclip",
    "alt": null,
    "description": "מפעיל ומכבה מצב מעוף וחדירה דרך קירות. ההנהלה מקבלת התראה",
    "note": "נדרש אישור לפני השימוש",
    "limits": null,
    "options": null
  },
  {
    "section": "game",
    "rankKey": "admin",
    "group": "תנועה וצפייה",
    "cmd": "/spec {id}",
    "alt": null,
    "description": "נכנס לצפייה בשחקן. /spec 0 יוצא",
    "note": "השחקן צריך להיות באותו מימד כמוך. רק בנוגע לסיט או חשד לצ׳יטים",
    "limits": null,
    "options": null
  },
  {
    "section": "game",
    "rankKey": "admin",
    "group": "תנועה וצפייה",
    "cmd": "/setcoords {x} {y} {z}",
    "alt": "/tp",
    "description": "משגר אותך לקואורדינטה שצוינה. נשמר בלוג",
    "note": null,
    "limits": null,
    "options": null
  },
  {
    "section": "game",
    "rankKey": "admin",
    "group": "טיפול בשחקן",
    "cmd": "/heal {id?}",
    "alt": null,
    "description": "מרפא לחיים מלאים. בלי id מרפא אותך",
    "note": "אוכל ושתייה מתמלאים רק כשהנהלת שרת ומעלה מרפאת",
    "limits": null,
    "options": null
  },
  {
    "section": "game",
    "rankKey": "admin",
    "group": "טיפול בשחקן",
    "cmd": "/forcerespawn {id}",
    "alt": null,
    "description": "מחזיר שחקן מת לבית החולים בכוח",
    "note": "עובד רק על שחקן מת. רק לצורך טיפול ברפורט או בסיט",
    "limits": null,
    "options": null
  },
  {
    "section": "game",
    "rankKey": "admin",
    "group": "טיפול בשחקן",
    "cmd": "/slay {id}",
    "alt": null,
    "description": "הורג את השחקן במקום",
    "note": "עד 3 פעמים בכל 5 שניות",
    "limits": null,
    "options": null
  },
  {
    "section": "game",
    "rankKey": "admin",
    "group": "טיפול בשחקן",
    "cmd": "/setjob {id} {job} {grade}",
    "alt": null,
    "description": "משנה לשחקן את העבודה ואת הדרגה בעבודה. נשמר בלוג",
    "note": "רק באישור של מנהל המקום / הפיקוד. העבודות drugs, drugdelivery, cardealer, cardealer2 — רק מהנהלת שרת",
    "limits": null,
    "options": null
  },
  {
    "section": "game",
    "rankKey": "admin",
    "group": "טיפול בשחקן",
    "cmd": "/skinsave",
    "alt": null,
    "description": "שומר את הסקין הנוכחי שלך לקובץ בשרת (כלי פיתוח)",
    "note": "עובד רק לדרגת אדמין עצמה — בדרגות שמעליה לא עושה כלום",
    "limits": null,
    "options": null
  },
  {
    "section": "game",
    "rankKey": "admin",
    "group": "רכבים ו-NPC",
    "cmd": "/car {model} {reason}",
    "alt": null,
    "description": "משגר לך רכב לפי שם המודל. מוחק קודם את הרכב שאתה יושב בו",
    "note": "נדרש אישור לפני השימוש. אדמין וסניור חייבים סיבה; מהנהלת שרת מספיק מודל",
    "limits": null,
    "options": null
  },
  {
    "section": "game",
    "rankKey": "admin",
    "group": "רכבים ו-NPC",
    "cmd": "/dv {id?}",
    "alt": "/cardel",
    "description": "מוחק את הרכב שאתה בתוכו, או את הקרוב אליך עד 5 מטר",
    "note": "מחיקה לפי id — רק מהנהלת שרת",
    "limits": null,
    "options": null
  },
  {
    "section": "game",
    "rankKey": "admin",
    "group": "רכבים ו-NPC",
    "cmd": "/pvall",
    "alt": null,
    "description": "מוחק את כל ה-NPC שאינם מוגנים (לא רכבים)",
    "note": "לא עובד לסניור אדמין (באג בקוד)",
    "limits": null,
    "options": null
  },
  {
    "section": "game",
    "rankKey": "admin",
    "group": "אינבנטורי",
    "cmd": "/openinv {id}",
    "alt": "/openinventory",
    "description": "פותח את האינבנטורי של השחקן. כל מה שלוקחים נשמר בלוג",
    "note": "רק בנוגע לסיטים, אין לנצל את זה. לפי דרגה אמיתית בלבד — רמת גישה מדיסקורד לא מספיקה",
    "limits": null,
    "options": null
  },
  {
    "section": "game",
    "rankKey": "admin",
    "group": "אינבנטורי",
    "cmd": "/clearinv {id?}",
    "alt": "/clearinventory",
    "description": "מרוקן לשחקן את כל האינבנטורי, כולל מזומן וכסף שחור (הבנק נשאר)",
    "note": "בלי id זה מרוקן את האינבנטורי שלך!",
    "limits": null,
    "options": null
  },
  {
    "section": "game",
    "rankKey": "admin",
    "group": "טלפון ומערכות",
    "cmd": "/toggleverified {app} {user} {flag}",
    "alt": null,
    "description": "נותן או מוריד סימן מאומת לחשבון ברשת החברתית",
    "note": "אפליקציות: birdy, trendy, instapic",
    "limits": null,
    "options": {
      "app": [
        "birdy",
        "trendy",
        "instapic"
      ]
    }
  },
  {
    "section": "game",
    "rankKey": "admin",
    "group": "טלפון ומערכות",
    "cmd": "/changepassword {app} {user} {password}",
    "alt": null,
    "description": "משנה סיסמה לחשבון באפליקציה בטלפון",
    "note": "אפליקציות: birdy, trendy, instapic, mail, darkchat. סיסמה של מילה אחת",
    "limits": {
      "password": {
        "oneWord": true
      }
    },
    "options": {
      "app": [
        "birdy",
        "trendy",
        "instapic",
        "mail",
        "darkchat"
      ]
    }
  },
  {
    "section": "game",
    "rankKey": "admin",
    "group": "טלפון ומערכות",
    "cmd": "/resetphonesecurity {id}",
    "alt": null,
    "description": "מאפס את נעילת הטלפון (קוד / פנים) של השחקן",
    "note": null,
    "limits": null,
    "options": null
  },
  {
    "section": "game",
    "rankKey": "admin",
    "group": "טלפון ומערכות",
    "cmd": "/ban",
    "alt": null,
    "description": "פותח את תפריט הבאנים והאזהרות",
    "note": "אדמין לא מאשר באן, רק נותן. לפי דרגה אמיתית בלבד. אי אפשר לבאן איש צוות בדרגה שווה או גבוהה משלך",
    "limits": null,
    "options": null
  },
  {
    "section": "game",
    "rankKey": "admin",
    "group": "טלפון ומערכות",
    "cmd": "/labrentals",
    "alt": null,
    "description": "מציג בצ׳אט את כל המעבדות, הגאנג השוכר והזמן שנשאר",
    "note": null,
    "limits": null,
    "options": null
  },
  {
    "section": "game",
    "rankKey": "admin",
    "group": "טלפון ומערכות",
    "cmd": "/refreshjobs",
    "alt": null,
    "description": "טוען מחדש עבודות ודרגות מהמסד (בלי הודעת אישור)",
    "note": null,
    "limits": null,
    "options": null
  },
  {
    "section": "game",
    "rankKey": "admin",
    "group": "ענישות Offline",
    "cmd": "/offlinemenu",
    "alt": null,
    "description": "פותח תפריט ענישה לשחקנים שלא נמצאים בשרת: עבודות שירות, Admin Jail ועוד",
    "note": "רק עם סיבה מוצדקת, אחרי בדיקה ועם תיעוד מתאים",
    "limits": null,
    "options": null
  },
  {
    "section": "game",
    "rankKey": "senior_admin",
    "group": "שיגור וקנסות",
    "cmd": "/giveweapon {id} {weapon} {ammo?}",
    "alt": null,
    "description": "משגר נשק לשחקן (למשל WEAPON_PISTOL). כל שיגור נשלח להתראת ההנהלה",
    "note": "נכשל אם האינבנטורי של השחקן מלא",
    "limits": null,
    "options": null
  },
  {
    "section": "game",
    "rankKey": "senior_admin",
    "group": "שיגור וקנסות",
    "cmd": "/giveitem {id} {item} {amount?}",
    "alt": null,
    "description": "משגר פריט לשחקן מחובר. כל שיגור נשלח להתראת ההנהלה",
    "note": "כסף חסום. פריטים בינוניים (משתקים, GPS ועוד) — מהנהלת שרת. חזקים (של שודים, סמים, צ׳יפים) — רק סופר אדמין",
    "limits": null,
    "options": null
  },
  {
    "section": "game",
    "rankKey": "senior_admin",
    "group": "שיגור וקנסות",
    "cmd": "/fine {id} {pay} {sum} {reason?}",
    "alt": null,
    "description": "מטיל קנס ולוקח את הסכום מהבנק או מהמזומן של השחקן",
    "note": null,
    "limits": null,
    "options": null
  },
  {
    "section": "game",
    "rankKey": "senior_admin",
    "group": "שיגור וקנסות",
    "cmd": "/giveskin",
    "alt": null,
    "description": "מתן סקין לשחקן",
    "note": null,
    "limits": null,
    "options": null
  },
  {
    "section": "game",
    "rankKey": "senior_admin",
    "group": "רכבים ושודים",
    "cmd": "/extras {why}",
    "alt": null,
    "description": "פותח תפריט אקסטרות לרכב שאתה בתוכו",
    "note": "סיבה של מילה אחת, לפחות 4 תווים ולא מספר",
    "limits": {
      "why": {
        "oneWord": true,
        "min": 4,
        "notNum": true
      }
    },
    "options": null
  },
  {
    "section": "game",
    "rankKey": "senior_admin",
    "group": "רכבים ושודים",
    "cmd": "/livery {why}",
    "alt": null,
    "description": "פותח תפריט ליברי לרכב שאתה בתוכו",
    "note": "סיבה של מילה אחת, לפחות 4 תווים ולא מספר",
    "limits": {
      "why": {
        "oneWord": true,
        "min": 4,
        "notNum": true
      }
    },
    "options": null
  },
  {
    "section": "game",
    "rankKey": "senior_admin",
    "group": "רכבים ושודים",
    "cmd": "/dvy {secs}",
    "alt": null,
    "description": "מוחק רכבים ריקים באזור הירקון — מיד, או אחרי ספירה לאחור. stop מבטל",
    "note": "חובה לכתוב שניות! בלי שניות זה מוחק את כל הרכבים מיד",
    "limits": null,
    "options": null
  },
  {
    "section": "game",
    "rankKey": "senior_admin",
    "group": "רכבים ושודים",
    "cmd": "/dvm {secs}",
    "alt": null,
    "description": "מוחק רכבים ריקים באזור המירור — מיד, או אחרי ספירה לאחור. stop מבטל",
    "note": "חובה לכתוב שניות! בלי שניות זה מוחק את כל הרכבים מיד",
    "limits": null,
    "options": null
  },
  {
    "section": "game",
    "rankKey": "senior_admin",
    "group": "רכבים ושודים",
    "cmd": "/resetrob",
    "alt": null,
    "description": "מאפס את הקולדאון של כל השודים בבת אחת",
    "note": null,
    "limits": null,
    "options": null
  },
  {
    "section": "tickets",
    "rankKey": null,
    "group": "",
    "cmd": "-move ls",
    "alt": "/move ls",
    "description": "העברה לקטגוריית טיקטים בטיפול",
    "note": null,
    "limits": null,
    "options": null
  },
  {
    "section": "tickets",
    "rankKey": null,
    "group": "",
    "cmd": "-move sa",
    "alt": "/move sa",
    "description": "העברה לקטגוריית טיקטים של סניורים בלבד",
    "note": null,
    "limits": null,
    "options": null
  },
  {
    "section": "tickets",
    "rankKey": null,
    "group": "",
    "cmd": "-move m",
    "alt": "/move m",
    "description": "העברה לקטגוריית טיקטים של הנהלה בלבד",
    "note": null,
    "limits": null,
    "options": null
  },
  {
    "section": "tickets",
    "rankKey": null,
    "group": "",
    "cmd": "-mamtin",
    "alt": null,
    "description": "העברה לקטגוריית ממתין לסגירה",
    "note": null,
    "limits": null,
    "options": null
  },
  {
    "section": "tickets",
    "rankKey": null,
    "group": "",
    "cmd": "-name",
    "alt": "/rename",
    "description": "שינוי שם לטיקט",
    "note": null,
    "limits": null,
    "options": null
  },
  {
    "section": "tickets",
    "rankKey": null,
    "group": "",
    "cmd": "-close@{user}",
    "alt": null,
    "description": "סגירת הטיקט על מי שלקח אותו",
    "note": null,
    "limits": null,
    "options": null
  },
  {
    "section": "tickets",
    "rankKey": null,
    "group": "",
    "cmd": "/addm",
    "alt": null,
    "description": "הוספת הנהלת משטרה / מד״א לטיקט",
    "note": null,
    "limits": null,
    "options": null
  },
  {
    "section": "tickets",
    "rankKey": null,
    "group": "",
    "cmd": "/ticketset {time}",
    "alt": null,
    "description": "הגדרת דדליין לטיקט",
    "note": null,
    "limits": null,
    "options": null
  },
  {
    "section": "tickets",
    "rankKey": null,
    "group": "",
    "cmd": "/checkcooldown",
    "alt": null,
    "description": "בדיקה אם לשחקן יש קולדאון ממשטרה / מד״א / פשע",
    "note": null,
    "limits": null,
    "options": null
  }
];

export const DEFAULT_PARAMS: ParamInput[] = [
  {
    "name": "id",
    "label": "ID שחקן",
    "short": null,
    "placeholder": "12",
    "ltr": true,
    "num": true,
    "options": []
  },
  {
    "name": "type",
    "label": "סוג כסף",
    "short": null,
    "placeholder": "cash",
    "ltr": true,
    "num": false,
    "options": [
      "cash",
      "bank",
      "crypto"
    ]
  },
  {
    "name": "account",
    "label": "חשבון",
    "short": null,
    "placeholder": "bank",
    "ltr": true,
    "num": false,
    "options": [
      "money",
      "bank",
      "black_money"
    ]
  },
  {
    "name": "amount",
    "label": "כמות / סכום",
    "short": null,
    "placeholder": "5000",
    "ltr": true,
    "num": true,
    "options": [
      "1",
      "10",
      "1000",
      "5000",
      "10000"
    ]
  },
  {
    "name": "item",
    "label": "שם פריט",
    "short": null,
    "placeholder": "water",
    "ltr": true,
    "num": false,
    "options": []
  },
  {
    "name": "model",
    "label": "קוד רכב (מודל)",
    "short": "מודל",
    "placeholder": "adder",
    "ltr": true,
    "num": false,
    "options": []
  },
  {
    "name": "job",
    "label": "שם העבודה",
    "short": "עבודה",
    "placeholder": "police",
    "ltr": true,
    "num": false,
    "options": []
  },
  {
    "name": "gang",
    "label": "כנופיה",
    "short": null,
    "placeholder": "ballas",
    "ltr": true,
    "num": false,
    "options": []
  },
  {
    "name": "grade",
    "label": "דרגה",
    "short": "דרגה",
    "placeholder": "0",
    "ltr": true,
    "num": true,
    "options": [
      "0",
      "1",
      "2",
      "3",
      "4"
    ]
  },
  {
    "name": "group",
    "label": "קבוצה",
    "short": null,
    "placeholder": "admin",
    "ltr": true,
    "num": false,
    "options": [
      "user",
      "mod",
      "admin",
      "superadmin"
    ]
  },
  {
    "name": "time",
    "label": "זמן",
    "short": null,
    "placeholder": "24h",
    "ltr": true,
    "num": false,
    "options": []
  },
  {
    "name": "user",
    "label": "שם משתמש באפליקציה",
    "short": "משתמש",
    "placeholder": "user",
    "ltr": true,
    "num": false,
    "options": []
  },
  {
    "name": "reason",
    "label": "סיבה",
    "short": null,
    "placeholder": "RDM - Random Deathmatch",
    "ltr": false,
    "num": false,
    "options": []
  },
  {
    "name": "message",
    "label": "הודעה",
    "short": "הודעה",
    "placeholder": "הקלד הודעה",
    "ltr": false,
    "num": false,
    "options": []
  },
  {
    "name": "seconds",
    "label": "זמן בשניות",
    "short": "שניות",
    "placeholder": "300",
    "ltr": true,
    "num": true,
    "options": [
      "60",
      "300",
      "600",
      "1800"
    ]
  },
  {
    "name": "report",
    "label": "מספר רפורט",
    "short": "מספר רפורט",
    "placeholder": "מהודעת הרפורט בצ׳אט",
    "ltr": true,
    "num": true,
    "options": []
  },
  {
    "name": "state",
    "label": "מצב",
    "short": "on/off",
    "placeholder": "on",
    "ltr": true,
    "num": false,
    "options": [
      "on",
      "off"
    ]
  },
  {
    "name": "target",
    "label": "ID או Steam",
    "short": "id / steam",
    "placeholder": "12 או steam:…",
    "ltr": true,
    "num": false,
    "options": []
  },
  {
    "name": "id2",
    "label": "ID שחקן 2",
    "short": "id",
    "placeholder": "13",
    "ltr": true,
    "num": true,
    "options": []
  },
  {
    "name": "id3",
    "label": "ID שחקן 3",
    "short": "id",
    "placeholder": "14",
    "ltr": true,
    "num": true,
    "options": []
  },
  {
    "name": "word",
    "label": "סיבה (מילה אחת)",
    "short": "סיבה",
    "placeholder": "סיט",
    "ltr": false,
    "num": false,
    "options": []
  },
  {
    "name": "x",
    "label": "X",
    "short": "x",
    "placeholder": "-269.4",
    "ltr": true,
    "num": false,
    "options": []
  },
  {
    "name": "y",
    "label": "Y",
    "short": "y",
    "placeholder": "-955.3",
    "ltr": true,
    "num": false,
    "options": []
  },
  {
    "name": "z",
    "label": "Z",
    "short": "z",
    "placeholder": "31.2",
    "ltr": true,
    "num": false,
    "options": []
  },
  {
    "name": "app",
    "label": "אפליקציה",
    "short": "אפליקציה",
    "placeholder": "birdy",
    "ltr": true,
    "num": false,
    "options": []
  },
  {
    "name": "flag",
    "label": "מאומת (1) או לא (0)",
    "short": "0/1",
    "placeholder": "1",
    "ltr": true,
    "num": true,
    "options": [
      "1",
      "0"
    ]
  },
  {
    "name": "password",
    "label": "סיסמה חדשה",
    "short": "סיסמה",
    "placeholder": "מילה אחת",
    "ltr": true,
    "num": false,
    "options": []
  },
  {
    "name": "weapon",
    "label": "קוד נשק",
    "short": "נשק",
    "placeholder": "WEAPON_PISTOL",
    "ltr": true,
    "num": false,
    "options": []
  },
  {
    "name": "ammo",
    "label": "תחמושת",
    "short": "תחמושת",
    "placeholder": "250",
    "ltr": true,
    "num": true,
    "options": []
  },
  {
    "name": "pay",
    "label": "מאיפה לקחת",
    "short": "bank/cash",
    "placeholder": "bank",
    "ltr": true,
    "num": false,
    "options": [
      "bank",
      "cash"
    ]
  },
  {
    "name": "sum",
    "label": "סכום",
    "short": "סכום",
    "placeholder": "5000",
    "ltr": true,
    "num": true,
    "options": []
  },
  {
    "name": "why",
    "label": "סיבה (מילה אחת)",
    "short": "סיבה",
    "placeholder": "בדיקה",
    "ltr": false,
    "num": false,
    "options": []
  },
  {
    "name": "secs",
    "label": "שניות או stop",
    "short": "שניות / stop",
    "placeholder": "30",
    "ltr": true,
    "num": false,
    "options": [
      "10",
      "30",
      "60",
      "stop"
    ]
  }
];

export const DEFAULT_TRAININGS: TrainingSeed[] = [
  {
    "rankKey": "helper",
    "title": "הדרכת הלפרים",
    "about": "הדרגה הראשונה בצוות. הפאנל עצמו נפתח רק ממודריטור, אבל הפקודות האלה עובדות להלפר בצ׳אט.",
    "chapters": [
      {
        "number": null,
        "title": "פתיחה",
        "body": "טוב חברים, ברוכים הבאים להדרכת הלפרים. היום נעבור על הדברים החשובים שאתם צריכים לדעת לפני שאתם מתחילים את התפקיד, איך מתנהלים בצוות, איך מטפלים בטיקטים ואיך משתמשים בגישות שקיבלתם. אני מבקש שתקשיבו, ואם יש משהו שלא ברור לכם, תשאלו."
      },
      {
        "number": 1,
        "title": "קליטת הלפרים",
        "body": "קודם כול, צריך לוודא שכולם נמצאים בשרת הצוות, שיש להם את כל החדרים והגישות הנדרשות, ושהשם בדיסקורד תואם לשם שלהם בסטים. אם חסרה לכם גישה או הרשאה, תפנו לגורם האחראי ואל תנסו לסדר את זה בעצמכם."
      },
      {
        "number": 2,
        "title": "היכרות עם ההנהלה",
        "body": "חשוב שתכירו את חברי ההנהלה ואת התפקיד של כל אחד. ככה תדעו למי לפנות כשיש בעיה או שאלה. בנושאים שקשורים לצוות, פונים קודם לאחראי הצוות ומתקדמים לפי הצורך.\n\n> כאן תציגו בקצרה את חברי ההנהלה ואת התפקידים שלהם."
      },
      {
        "number": 3,
        "title": "תפקיד הלפר",
        "body": "התפקיד שלכם הוא לעזור לשחקנים ולטפל בפניות במסגרת הסמכות שלכם. מצופה מכם להיות פעילים, רציניים, סבלניים ומכבדים. אתם מייצגים את צוות השרת, ולכן חשוב לשמור על התנהלות מקצועית. אם אתם לא יודעים איך לטפל במקרה מסוים, אל תנחשו, תפנו לגורם המתאים."
      },
      {
        "number": 4,
        "title": "העלאות והיררכיה",
        "body": "העלאות בצוות מתבצעות בהתאם לנהלים, לפעילות ולהתנהלות של חבר הצוות. חשוב להבין שלכל דרגה יש סמכויות ואחריות משלה. אם יש לכם שאלה או בעיה שקשורה לצוות, תפנו לאחראי הצוות ואל תעקפו את ההיררכיה ללא סיבה מוצדקת."
      },
      {
        "number": 5,
        "title": "הדרכת טיקטים",
        "body": "בטיקטים חשוב לקרוא קודם את הפנייה ולהבין מה השחקן צריך. עונים בצורה ברורה ומכבדת, ומשתמשים בפורמטים שנקבעו לצוות.\n\n> כאן תפתחו את חדר הפורמטים ותציגו אותו.\n\nאל תתווכחו עם שחקנים, אל תבטיחו דברים שאתם לא מוסמכים לקיים ואל תמציאו תשובות. אם אתם לא יודעים לטפל בטיקט, תעבירו את הנושא לגורם המתאים.\n\n[לפקודות הטיקטים](/commands#tickets)"
      },
      {
        "number": 6,
        "title": "חדרי הדיסקורד",
        "body": "אני רוצה שכולם יכירו את החדרים החשובים בשרת הצוות, במיוחד את חדרי הנהלים, העדכונים, הפקודות והתקשורת הצוותית. תבדקו את ההודעות והנהלים לפני שאתם שואלים שאלות, ותדאגו להישאר מעודכנים בשינויים."
      },
      {
        "number": 7,
        "title": "חדר הפקודות",
        "body": "עכשיו נעבור על חדר הפקודות ונכיר את הפקודות הרלוונטיות לתפקיד. חשוב שתבינו מה כל פקודה עושה ומתי משתמשים בה. אל תשתמשו בפקודה שאתם לא מכירים או שאתם לא בטוחים שמותר לכם להפעיל.\n\n> כאן תפתחו את חדר הפקודות ותעברו בקצרה על הפקודות."
      },
      {
        "number": 8,
        "title": "גישות והרשאות",
        "body": "נעבור בקצרה על ההרשאות המרכזיות:\n\n`/reply` — תגובה לקווסטים.\n`/a` — צ׳אט האדמין לצורך תקשורת צוותית רלוונטית.\n`/gag` — מתן מיוט זמני בצ׳אט.\n`/ungag` — הסרת מיוט זמני. אין להסיר מיוט שאיש צוות אחר נתן ללא הצדקה ובהתאם לנהלים.\n`/follow` — מעקב אחרי חבר צוות לצורך צפייה בסיטים.\n\nתזכרו שכל פקודה וכל הרשאה נועדו לביצוע התפקיד בלבד. משתמשים בהן באחריות ובהתאם לסמכויות שלכם."
      },
      {
        "number": 9,
        "title": "צפיות בסיטים",
        "body": "לפני שמתחילים לטפל בסיטים באופן עצמאי, צריך ללמוד מחברי צוות מנוסים. במהלך הצפייה שימו לב איך הם בודקים מקרים, מדברים עם שחקנים ומקבלים החלטות. אם משהו לא ברור לכם, תשאלו ותלמדו מהמקרה. המטרה היא שתגיעו מוכנים לפני שתטפלו בסיטים בעצמכם."
      },
      {
        "number": 10,
        "title": "רצינות והתנהלות בצוות",
        "body": "אנחנו מצפים מכל אחד לקחת את התפקיד ברצינות, להיות פעיל ולהקשיב להנחיות. מותר לטעות, אבל צריך ללמוד מהטעויות ולהשתפר. מי שלא יעמוד בציפיות ולא ייקח את התפקיד ברצינות עלול לא להישאר בצוות. בנוסף, שומרים על כבוד הדדי מול שחקנים ומול חברי הצוות."
      },
      {
        "number": 11,
        "title": "ניצול גישות",
        "body": "חל איסור להשתמש בהרשאות לצרכים אישיים, בשביל לפגוע בשחקנים או כדי לפתור ריבים אישיים. הגישות ניתנו לכם לצורך התפקיד בלבד. כל שימוש לא תקין עלול להוביל לטיפול משמעתי בהתאם לחומרת המקרה."
      },
      {
        "number": 12,
        "title": "סיכום ההיררכיה",
        "body": "לסיכום, בנושאים שקשורים לצוות פונים קודם לאחראי הצוות, משם לדרגים שמעליו ובהתאם לצורך למנהל השרת. לא עוקפים את ההיררכיה ללא סיבה מוצדקת, ופועלים לפי הנהלים במקרים דחופים."
      },
      {
        "number": null,
        "title": "סיום",
        "body": "טוב חברים, זה הכול להיום. אני מצפה מכם לקחת את התפקיד ברצינות, להכיר את הנהלים ולהשתמש בגישות שלכם באחריות. אם אתם לא יודעים משהו, תשאלו במקום לפעול על דעת עצמכם. בהצלחה לכולם בתפקיד, ואם יש שאלות אפשר לשאול עכשיו."
      }
    ]
  },
  {
    "rankKey": "moderator",
    "title": "הדרכת MOD",
    "about": "כולל גם את כל הפקודות של הלפר.",
    "chapters": [
      {
        "number": null,
        "title": "פתיחה",
        "body": "טוב חברים, היום נעבור על הדרכת ה-MOD של NEW GAMERS. המטרה היא שתבינו איך להתנהל בתפקיד, איך להשתמש בהרשאות שלכם נכון ואיך לעבוד לפי הנהלים של השרת.\n\nחשוב לי להדגיש שההרשאות שקיבלתם הן אחריות, ולא משהו שמשתמשים בו לצרכים אישיים. אם משהו לא ברור, תשאלו לפני שאתם פועלים."
      },
      {
        "number": 1,
        "title": "קליטת המודרייטורים",
        "body": "בקליטת MOD חדש צריך לתת לו את הרולים המתאימים בשרת הראשי ובשרת הצוות, לדאוג לחדר האישי שלו ולוודא שיש לו את כל ההרשאות והגישות הנדרשות לתפקיד.\n\nחשוב לבדוק שהכול עובד בפועל ולא להסתפק רק במתן הרולים."
      },
      {
        "number": 2,
        "title": "ניהול סיטים",
        "body": "סיטים מתנהלים אך ורק באי סיטים. אסור לטפל בסיטים של עצמכם, לנצל הרשאות לצרכים אישיים או לקחת רפורטים בזמן שאתם בתפקיד משטרתי או מד\"א.\n\nאין להשתגר באמצע סיטואציה ללא אישור. במקרה שיש צורך להשתגר, פונים לאדמין ומעלה, מוודאים שהוא לא נמצא בעצמו בסיטואציה וממתינים לאישור.\n\nבנוסף, אין להוריד עונש שנתן חבר צוות אחר ללא אישור ממנו או מהנהלת השרת, בהתאם לנהלים."
      },
      {
        "number": 3,
        "title": "פאנל הצוות",
        "body": "נעבור בשיתוף מסך על פאנל הצוות ונכיר את האפשרויות הרלוונטיות לתפקיד, את הפעולות שניתן לבצע ואת המידע שיכול לעזור לנו בטיפול בסיטים.\n\nחשוב להשתמש בפאנל רק במסגרת הסמכויות שלכם. אם אתם לא יודעים מה פעולה מסוימת עושה או אם מותר לכם לבצע אותה, תבררו לפני השימוש."
      },
      {
        "number": 4,
        "title": "TrustScore",
        "body": "נעבור על חדר ה-TrustScore ונלמד כיצד המערכת מסייעת בקבלת החלטות על ענישה, בהתאם לנתוני השחקן ולנהלים.\n\nשימו לב, מספר הנקודות המדויק של שחקן הוא מידע פנימי. אין למסור אותו לשחקנים ואין להדליף מידע מתוך חדר ה-TrustScore."
      },
      {
        "number": 5,
        "title": "לוגים",
        "body": "נעבור בשיתוף מסך על הלוגים, בעיקר בקטגוריית \"לוגים צוות נמוך\", ונלמד איך למצוא מידע ולהשתמש בו בזמן טיפול בסיטים.\n\nלדוגמה, אם שחקן בשם סיאל יוצא מהשרת במהלך טיפול ברפורט וה-ID שלו היה 601, צריך לבדוק בלוגים הרלוונטיים מי השחקן, מתי יצא והאם קיימים רישומים נוספים שקשורים למקרה.\n\nחשוב לא להסתמך על ה-ID בלבד, אלא להצליב פרטים ולוודא שהמידע שייך לשחקן הנכון.\n\n### לוגים-צוות-נמוך\n- לוגים-כניסות-יציאות\n- לוגים-הריגות\n- לוגים-ריספאון\n- לוגים-תא-כפפות\n- לוגים-בגאז\n- לוגים-me-do\n- לוגים-drop\n- לוגים-שוד-כספומט\n- לוגים-give\n- לוגים-חיפוש\n- לוגים-שודים\n- לוגים-פאון-שופ\n- לוגים-חנות-רכבים\n\n### לוגים-כלליים\n- לוגים-בנק\n\n### Phone\n- לוגים-תמונות-birdy\n- שיחות-טלפון\n- הודעות-בטלפון\n- לוגים-instapic\n- הודעות-birdy\n- לוגים-מרקט\n- לוגים-דארק-צאט\n- לוגים-סטורי\n- yellowpage\n- מייל\n- ארנק\n- שרותי-עסקים\n\nבסיום נעבור על כמה שאלות קצרות כדי לוודא שאתם יודעים לחפש מידע בלוגים בעצמכם."
      },
      {
        "number": 6,
        "title": "פקודות בשרת",
        "body": "נעבור על הפקודות המרכזיות שאתם צריכים להכיר:\n\n### תקשורת צוות\n\n`/a {message}` — שליחת הודעה בצ׳אט הצוות.\n\n### ניהול מיקום\n\n`/bring {id}` — הבאת שחקן אליכם.\n`/goto {id}` — השתגרות אל שחקן.\n`/tpm` — השתגרות למיקום שסומן במפה.\n\n### עונשים\n\n`/cs {id} {time} {reason}` — שליחת שחקן לעבודות שירות.\n`/jail {id} {time} {reason}` — שליחת שחקן לאדמין ג׳ייל, מומלץ דרך הפאנל.\n`/ecs {id}` — הורדת עבודות שירות.\n`/checkcs {id}` — בדיקת סיבת עבודות השירות.\n`/checkjail {id}` — בדיקת סיבת האדמין ג׳ייל.\n\n### צ׳אט\n\n`/gag {id} {seconds}` — השתקת שחקן בצ׳אט OOC.\n`/ungag {id}` — הסרת ההשתקה.\n\n### העברת שחקנים\n\n`/Legion {id}` — שליחת שחקן לירקון.\n`/emst {id}` — שליחת שחקן לתחנת מד״א.\n`/pst {id}` — שליחת שחקן לתחנת המשטרה.\n\n### סיטים\n\n`/revive {id} {word}` — החייאת שחקן לצורך סיט.\n`/tr {report}` — לקיחת רפורט.\n`/sit {id} {id2?} {id3?}` — העברת שחקנים לאי סיטים, עד שלושה איידי בכל פעם.\n`/reply {id} {message}` — מענה לשחקן בצ׳אט.\n\nלפני כל פעולה צריך לוודא שבחרתם בשחקן הנכון ושיש לכם סמכות לבצע אותה."
      },
      {
        "number": 7,
        "title": "דגשים לסיום",
        "body": "לסיום, תזכרו שההרשאות נועדו לעבודה בלבד. אין לנצל אותן, לטפל בסיטים שאתם מעורבים בהם, לקחת רפורטים בזמן תפקיד משטרתי או מד\"א, או להוריד עונשים ללא אישור.\n\nיש לשמור על המידע הפנימי של הצוות, להשתמש ב-TrustScore ובלוגים בהתאם לנהלים, ולפנות לדרג שמעליכם בכל מקרה של ספק.\n\nאני מצפה מכולם לעבוד בצורה אחראית ומקצועית. עדיף לשאול ולוודא מאשר לבצע פעולה לא נכונה.\n\nעכשיו נעבור על כמה שאלות קצרות כדי לוודא שהכול ברור. בהצלחה לכולם בתפקיד ב-NEW GAMERS!"
      }
    ]
  },
  {
    "rankKey": "admin",
    "title": "הדרכת ADMIN",
    "about": "כולל גם את כל הפקודות של הלפר ומודרייטור.",
    "chapters": [
      {
        "number": null,
        "title": "פתיחה",
        "body": "טוב חברים, היום נעבור על הדרכת ה-ADMIN ונבין מה האחריות שלכם בתפקיד, איך אתם אמורים לעזור לצוות שמתחתיכם ואיך להשתמש נכון בהרשאות שקיבלתם.\n\nחשוב להבין שתפקיד ה-ADMIN הוא לא רק לטפל בסיטים בעצמו, אלא גם לעזור לצוות, לפקח על התנהלות תקינה ולוודא שהעבודה מתבצעת לפי הנהלים."
      },
      {
        "number": 1,
        "title": "הסבר התפקיד",
        "body": "בתור ADMIN, אתם אחראים לעזור לחברי הצוות שמתחתיכם, להכווין אותם במקרים שהם לא בטוחים כיצד לטפל בהם ולסייע במקרים מורכבים יותר.\n\nבנוסף, אתם אחראים לאשר באנים בהתאם לנהלים ולחדר אישורי הבאנים, שנמצא בקישור המצורף בהדרכה.\n\nכמו כן, יש לטפל בחדר העונשים שלא ניתנו ולוודא שהמקרים מטופלים בצורה מסודרת.\n\nל-ADMIN יש גם אפשרות להעניש שחקנים שנמצאים Offline. חשוב להשתמש באפשרות הזאת רק כאשר קיימת סיבה מוצדקת ותיעוד מתאים.\n\nחלק נוסף בתפקיד הוא לקחת הלפרים לצפייה בסיטים, כדי שיוכלו ללמוד כיצד מתנהלים במקרים אמיתיים. בזמן הצפייה חשוב להסביר להם מה נעשה, למה נעשה ואיך צריך לפעול בהתאם לנהלים.\n\nהמטרה היא לא רק לפתור את המקרה הנוכחי, אלא גם לעזור לצוות שמתחתיכם להשתפר ולדעת להתמודד עם מקרים דומים בעתיד."
      },
      {
        "number": 2,
        "title": "לוגים שנפתחו",
        "body": "נעבור על הלוגים שנפתחו ונלמד כיצד להבין מה התרחש בכל אירוע.\n\nבכל לוג צריך לזהות מי ביצע את הפעולה, על איזה שחקן היא בוצעה והאם היא התבצעה בצורה תקינה.\n\nאין צורך להיכנס לכל פרט קטן. המטרה היא להבין את האירוע ולתת הסבר קצר וברור על מה שקרה.\n\nבמהלך ההדרכה נעבור על התמונות המצורפות, ננתח את האירועים ונבדוק אם הפעולות שבוצעו תואמות לנהלים.\n\nחשוב שתדעו לקרוא לוגים בעצמכם, משום שהם יכולים לעזור לכם לבדוק מקרים, להבין החלטות של חברי צוות ולזהות פעולות שדורשות בירור."
      },
      {
        "number": 3,
        "title": "Admin Panel וענישות Offline",
        "body": "נעבור עכשיו על ה-Admin Panel, בדגש על תפריט הבאנים ועל מערכת הענישות Offline.\n\nהפקודה /offlinemenu פותחת תפריט שמאפשר להעניש שחקנים שאינם נמצאים כרגע בשרת, כולל עבודות שירות, Admin Jail וענישות נוספות בהתאם להרשאות הקיימות.\n\nלפני כל ענישה Offline, צריך לוודא שיש סיבה מוצדקת, שהמקרה נבדק ושקיים תיעוד מתאים. העובדה שהשחקן לא נמצא בשרת לא פוטרת אותנו מהצורך לפעול לפי הנהלים.\n\nנעבור גם על תפריט הבאנים ונחדד שבאן צריך להתבצע בהתאם לנהלים ולאישורים הנדרשים בחדר אישורי הבאנים."
      },
      {
        "number": 4,
        "title": "פקודות בשרת",
        "body": "נעבור על הפקודות המרכזיות בתפקיד.\n\nהפקודה /car (car code) (reason) משמשת לשיגור רכב לצורך סיט או טיפול. לפני השימוש בה יש לקבל אישור.\n\nהפקודה /openinv (id) מאפשרת לפתוח אינבנטורי של שחקן. משתמשים בה רק כשיש צורך הקשור לטיפול בסיט, ולא לצרכים אישיים.\n\nהפקודה /forcerespawn (id) משמשת לביצוע Force Respawn לשחקן לצורך טיפול ברפורט או בסיט.\n\nהפקודה /spec (id) מאפשרת לצפות בשחקן, לצורך טיפול בסיט או במקרה של חשד לצ׳יטים.\n\nהפקודה /ban פותחת את תפריט הבאנים. יש לפעול בהתאם לנהלים ולדרישות האישור.\n\nהפקודה /setjob (id) (job name) (rank) מאפשרת לתת לשחקן עבודה ודרגה. יש להשתמש בה רק לאחר קבלת אישור ממנהל המקום או מהפיקוד הרלוונטי.\n\nהפקודה /noclip מאפשרת לעבור למצב ריחוף. גם כאן נדרש אישור לפני השימוש.\n\nחשוב לזכור שלא משתמשים בפקודות רק משום שיש לנו גישה אליהן. כל פעולה צריכה להיות מוצדקת, קשורה לתפקיד ולהתבצע במסגרת הסמכויות שלנו."
      },
      {
        "number": 5,
        "title": "דגשים לסיום",
        "body": "לסיום, אני רוצה שתזכרו שבתור ADMIN אתם לא רק אחראים על הפעולות שלכם, אלא גם משמשים גורם מסייע ומכווין לשאר הצוות.\n\nתעזרו לחברי הצוות שמתחתיכם, תוודאו שהנהלים נשמרים ותטפלו במקרים בצורה מסודרת ומקצועית.\n\nאין לנצל הרשאות לצרכים אישיים, אין לבצע פעולות ללא סיבה מוצדקת, ובכל מקרה של ספק צריך לעצור ולבקש אישור מהדרג המתאים.\n\nהמטרה היא לשמור על צוות מקצועי שעובד בצורה אחידה, אחראית והוגנת.\n\nזה הכול מבחינת ההדרכה. עכשיו נעבור על כמה שאלות קצרות כדי לוודא שהכול ברור ושאתם יודעים ליישם את הדברים בפועל."
      },
      {
        "number": null,
        "title": "פקודות בשרת FiveM",
        "body": "רשימת כל הפקודות של האדמין בשרת המשחק:\n\n`/a {message}` — צ׳אט צוות.\n`/follow {id}` — לעקוב אחרי אדמין ומעלה.\n`/bring {id}` — להביא שחקן אליך.\n`/goto {id}` — ללכת לשחקן.\n`/cs {id} {time} {reason}` — לשים לשחקן עבודות שירות.\n`/jail {id} {time} {reason}` — לשים לשחקן אדמין ג׳ייל.\n`/gag {id} {seconds}` — להשתיק שחקן בצ׳אט הראשי (במשחק).\n`/ungag {id}` — להוריד לשחקן השתקה מהצ׳אט הראשי (במשחק).\n`/Legion {id}` — לשלוח שחקן לירקון.\n`/emst {id}` — לשלוח שחקן לתחנת מד״א.\n`/pst {id}` — לשלוח שחקן לתחנת משטרה.\n`/revive {id} {word}` — להחיות שחקן.\n`/tpm` — להשתגר למקום המסומן במפה.\n`/tr {report}` — לקחת רפורט (בשרת המשחק).\n`/sit {id} {id2?} {id3?}` — לקחת שחקנים לסיט (מקסימום שלושה איידי).\n`/ecs {id}` — לשחרר שחקן מעבודות שירות.\n`/reply {id} {message}` — לענות לשאלה של שחקן (צ׳אט משחק).\n`/freeze {id}` — להקפיא שחקן. עושים שוב כדי להוריד את ההקפאה.\n`/car {model} {reason}` — לשגר רכב (רק בשביל סיטים וכו׳).\n`/openinv {id}` — לפתוח לשחקן את האינבנטורי (רק בנוגע לסיטים, אין לנצל את זה!).\n`/forcerespawn {id}` — לעשות לשחקן פורס ריספאון (רק בשביל רפורט!).\n`/spec {id}` — לצפות בשחקן (בנוגע לסיט או חשד לצ׳יטים!).\n`/checkjail {id}` — לבדוק סיבת האדמין ג׳ייל.\n`/checkcs {id}` — לבדוק סיבה לעבודות שירות.\n`/ban` — פותח תפריט באנים (אדמין לא מאשר באן, רק יש לו גישה לתת!).\n`/setjob {id} {job} {grade}` — לשים לשחקן ג׳וב (רק באישור של מנהל המקום / הפיקוד!)."
      }
    ]
  },
  {
    "rankKey": "senior_admin",
    "title": "הדרכת SENIOR",
    "about": "כולל גם את כל הפקודות של הלפר, מודרייטור ואדמין.",
    "chapters": [
      {
        "number": null,
        "title": "פתיחה",
        "body": "טוב חברים, היום נעבור על הדרכת ה-SENIOR ונכיר את תחומי האחריות שלכם, את החדרים והמערכות שתעבדו איתם ואת הסמכויות שניתנו לכם.\n\nבתור SENIOR, האחריות שלכם היא לעזור לצוות, לפקח על התנהלות תקינה, לנהל עסקים ולוודא שהכול מתנהל בהתאם לנהלים. חשוב לזכור שכל הרשאה מגיעה עם אחריות, ולכן כל פעולה צריכה להתבצע בשיקול דעת."
      },
      {
        "number": 1,
        "title": "לוגים שנפתחו",
        "body": "נעבור על הלוגים שמופיעים בתמונות ונלמד להבין מה כל אחד מהם מציג: מה הפעולה שבוצעה, מי ביצע אותה, על מי או על מה היא בוצעה ומה המשמעות שלה.\n\nנשים דגש מיוחד על לוגים הקשורים לעסקים, כדי שתדעו לזהות בעיות, חריגות ופעולות שדורשות בדיקה. חשוב להבין כיצד להשתמש במידע לצורך ניהול ובקרה ולא לקפוץ למסקנות לפני שבודקים את הפרטים.\n\n### מעקב עבודות\n- לוגים-משיכת-כסף-מעסיקים\n- לוגים-פעולות-בוס-מניו\n- שיפורים-מוסכים\n- קבלות-עבודות\n- לוגים-הזמנות-רכבים\n- לוגים-התקשרות-לעסקים\n- לוגים-מחזור-עסק\n- לוגים-פיצה\n- לוגים-עבודת-מחזור\n- עבודת-עץ-גרירת-רכבים\n- לוגים-עבודת-חלונות\n- לוגים-עבודות-זבל\n- לוגים-עבודת-ברינקס\n- לוגים-עבודות-סמים\n- נתינת-בונוס-משטרה\n- עבודה-transport\n- לוגים-מכולת\n- illegalmenu-moneywash\n- לוגים-חנויות-מוסכים\n\n### לוגים משטרה\n- לוגים-הפקדת-סטאש\n- לוגים-דוחות-רכבים\n- משא-ומתן-משטרה\n- לוגים-נשקייה-משטרתית\n\n### לוגים מערכת לוטו\n- לוגים-כרטיסי-גירוד\n- לוגים-ניהול-מערכת-הלוטו"
      },
      {
        "number": 2,
        "title": "חדרים שנפתחו",
        "body": "### 🔒 אישור-החזרים\n\nנעבור על תהליך ההתפקדות ועל אופן הטיפול בבקשות להחזרים. לפני אישור החזר, יש לבדוק את המקרה, להבין את הסיבה ולוודא שהבקשה מוצדקת.\n\nחשוב לזכור: אין לאשר החזר מעל 50,000 ש״ח ללא אישור ההנהלה, ואין לאשר החזר של כסף שחור ללא אישור ההנהלה. ההחזר עצמו מתבצע בשרת לאחר האישור. בהמשך תקבלו גישה לקודים המתאימים, בהתאם לכמות ההחזרים שתבצעו ולאופן שבו תנהלו אותם.\n\n### 🔒 שודים-שהתפוצצו-רידו\n\nיש לבצע התפקדות על שודים שהתפוצצו ועל שודים שבוצע להם רידו, כלומר שוד חוזר. חשוב לשמור על מידע מסודר כדי שניתן יהיה לעקוב אחר המקרים ולבדוק אותם במידת הצורך.\n\n### 🔒 צוות-ראשי\n\nנעבור על מטרת החדר, אופן השימוש בו וסוגי המקרים שאמורים להגיע אליו. יש להעביר מידע בצורה מסודרת וברורה כדי שהגורמים הרלוונטיים יוכלו להמשיך בטיפול."
      },
      {
        "number": 3,
        "title": "פקודות בשרת",
        "body": "נעבור על הפקודות המרכזיות בתפקיד:\n\n`/giveitem {id} {item} {amount?}` — מתן פריט לשחקן.\n`/giveweapon {id} {weapon} {ammo?}` — מתן נשק וכמות תחמושת.\n`/giveskin` — מתן סקין לשחקן.\n`/dvy {secs}` — מחיקת רכבים באזור הירקון. יש לציין את מספר השניות הנדרש בעת השימוש.\n`/extras {why}` — בדיקת אפשרויות ה-Extras הזמינות ברכב.\n`/livery {why}` — בדיקת אפשרויות ה-Livery הזמינות ברכב.\n\nיש להשתמש בפקודות רק לצורך מוצדק ובהתאם לסמכויות שלכם. לפני כל פעולה, ודאו שאתם יודעים מה היא עושה ושיש לכם אישור במקרים שבהם הוא נדרש."
      },
      {
        "number": 4,
        "title": "שרת העבודות",
        "body": "יש לתת את הרולים המתאימים לכל עובד בהתאם לתפקידו ולסמכויותיו. בנוסף, מקבלים מאחראי העסקים את העסקים המיועדים לניהול ומבצעים תדרוך מסודר על הנהלים, תחומי האחריות ואופן הטיפול בבעיות."
      },
      {
        "number": 5,
        "title": "שרת הפורום",
        "body": "יש לתת את הרולים המתאימים ולהסביר את אופן העבודה בפורום.\n\nהאחריות שלכם היא לתת מענה ראשוני לטיקטים, להבין את הבעיה של המשתמש, לסכם את המקרה להנהלה בצורה ברורה, לתייג את גורם ההנהלה הרלוונטי ולוודא שהטיקט לא נשאר ללא מענה.\n\nהמטרה היא לסנן ולסדר את הפניות כך שההנהלה תקבל את המידע החשוב ותוכל להמשיך בטיפול בצורה יעילה."
      },
      {
        "number": 6,
        "title": "ניהול עסקים",
        "body": "את העסקים המיועדים לניהול תקבלו מאחראי העסקים. לאחר קבלת העסק, יש לבצע תדרוך מסודר למנהלים ולהסביר להם את התפקיד, הנהלים, אופן הטיפול בבעיות ודרך הדיווח להנהלה.\n\nבנוסף, יש לעקוב אחר פעילות העסק, להכיר את הלוגים הרלוונטיים ולבדוק מקרים חריגים במידת הצורך."
      },
      {
        "number": 7,
        "title": "דגשים לסיום",
        "body": "לסיום, תזכרו שתפקיד ה-SENIOR דורש אחריות, סדר ושיקול דעת. יש לבדוק בקשות להחזרים לפני אישור, לתעד מקרים בצורה מסודרת, לעקוב אחר העסקים שבאחריותכם ולוודא שטיקטים מקבלים מענה.\n\nאין להשתמש בהרשאות ללא סיבה מוצדקת או לבצע פעולות שחורגות מהסמכויות שלכם. במקרה של ספק, פונים להנהלה ומקבלים אישור לפני שממשיכים.\n\nהמטרה היא שכל אחד מכם יידע לנהל את תחומי האחריות שלו בצורה מקצועית ועצמאית, תוך שמירה על הנהלים ושיתוף פעולה עם שאר הצוות.\n\nבהצלחה לכולם בתפקיד!"
      }
    ]
  }
];
