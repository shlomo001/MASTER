import { Component, type ErrorInfo, type ReactNode } from "react";

/**
 * תקלה בעמוד אחד לא מחשיכה את כל האתר: מוצגת הודעה עם אפשרות לטעון מחדש.
 * (בלי זה React מוחק את כל המסך ונשאר מסך שחור.) מתאפס במעבר לעמוד אחר, כי ה-main מקבל key לפי הכתובת.
 */
export class PageErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("page crashed:", error, info.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <section className="card tone-danger" role="alert">
        <div className="card-head"><h2>משהו השתבש בעמוד הזה</h2></div>
        <p>שאר האתר עובד. אפשר לטעון את העמוד מחדש או לעבור לעמוד אחר מהתפריט.</p>
        <p className="hint" dir="ltr">{this.state.error.message}</p>
        <div className="btns mt">
          <button className="btn primary" onClick={() => location.reload()}>טעינה מחדש</button>
        </div>
      </section>
    );
  }
}
