// The desk's marks are drawn as its trees are: a bark stem, a leaf at the end.
const stem={fill:'none',stroke:'currentColor',strokeWidth:1.5,strokeLinecap:'round',strokeLinejoin:'round'} as const;
const Shoot=({flip=false}:{flip?:boolean})=>
  <svg width="21" height="21" viewBox="0 0 24 24" aria-hidden="true" className="ann-shoot">
    <g transform={flip?'matrix(-1 0 0 1 24 0)':undefined}>
      <path {...stem} d="M19.6 18.6C20.4 11.6 15.6 8.9 6.2 9"/>
      <path className="ann-leaf" d="M3.6 9C5 5.4 8 4 10.8 4.2 9.8 7.2 7.2 9 3.6 9Z"/>
      <path className="ann-leaf" d="M3.6 9C5.2 12.5 8 13.6 10.8 13.1 9.7 10.5 7.2 9 3.6 9Z"/>
    </g>
  </svg>;
export const UndoIcon=()=><Shoot/>;
export const RedoIcon=()=><Shoot flip/>;
export const MoreIcon=()=><svg width="21" height="21" viewBox="0 0 24 24" aria-hidden="true">
  <circle className="ann-bud" cx="5" cy="12" r="1.9"/><circle className="ann-bud" cx="12" cy="12" r="1.9"/><circle className="ann-bud" cx="19" cy="12" r="1.9"/>
</svg>;

/** A tree read down its side: what stands on it, line by line. */
export const IndexIcon=()=><svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
  <path {...stem} stroke="var(--bark)" d="M5 4V16.5Q5 18.5 7 18.5H8.5M5 7Q5 9 7 9H8.5M5 11.8Q5 13.8 7 13.8H8.5"/>
  <path {...stem} d="M11.5 9H20M11.5 13.8H17.5M11.5 18.5H19"/><circle className="ann-bud" cx="5" cy="4" r="1.9"/>
</svg>;

/** The Library's own pen, a tower with a nib, lying in the toolbar. */
export const PenIcon=()=><i className="ann-pen" aria-hidden="true"/>;

