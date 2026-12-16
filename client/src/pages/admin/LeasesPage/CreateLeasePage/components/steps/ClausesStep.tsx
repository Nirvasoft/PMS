import { useState } from 'react';
import type { FormState } from '../../types';

export function ClausesStep({ form, set, libraryClauseList }: { form: FormState; set: Function; libraryClauseList: any[] }) {
  const [customTitle, setCustomTitle] = useState('');
  const [customContent, setCustomContent] = useState('');

  const addLibraryClause = (c: { title: string; content: string }) => {
    if (form.clauses.some((x: any) => x.title === c.title)) return;
    set('clauses', [...form.clauses, { title: c.title, content: c.content }]);
  };

  const addCustom = () => {
    if (!customTitle.trim() || !customContent.trim()) return;
    set('clauses', [...form.clauses, { title: customTitle.trim(), content: customContent.trim() }]);
    setCustomTitle('');
    setCustomContent('');
  };

  return (
    <div className="step-content cl-clauses-step">
      <h3>Clauses &amp; Special Conditions</h3>

      <div className="cl-clauses-cols">
        {/* Left Column: Library + Selected */}
        <div className="cl-clauses-col">
          {libraryClauseList.length > 0 && (
            <div className="cl-clause-panel">
              <div className="cl-clause-panel-head">
                <span>Clause Library</span>
                <span className="cl-clause-count">{libraryClauseList.length}</span>
              </div>
              <div className="cl-clause-list">
                {libraryClauseList.map((c: any) => {
                  const added = form.clauses.some((x: any) => x.title === c.title);
                  return (
                    <div key={c.id} className={`cl-lib-row${added ? ' is-added' : ''}`}>
                      <div className="cl-lib-info">
                        <span className="cl-lib-title">{c.title}</span>
                        {c.isStandard && <span className="cl-std-pill">Standard</span>}
                      </div>
                      <button
                        type="button"
                        className={`pms-act-btn ${added ? 'pms-act-btn--outline' : 'pms-act-btn--accent-soft'} cl-clause-btn`}
                        disabled={added}
                        onClick={() => addLibraryClause(c)}
                      >
                        {added ? 'Added' : 'Add'}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div className="cl-clause-panel" style={{ flex: 1 }}>
            <div className="cl-clause-panel-head">
              <span>Selected Clauses</span>
              <span className="cl-clause-count">{form.clauses.length}</span>
            </div>
            <div className="cl-clause-list">
              {form.clauses.length === 0 ? (
                <div className="cl-clause-empty">No clauses selected yet.</div>
              ) : (
                form.clauses.map((c: any, i: number) => (
                  <div key={i} className="cl-sel-card">
                    <div className="cl-sel-head">
                      <strong>{c.title}</strong>
                      <button
                        type="button"
                        className="cl-sel-remove"
                        onClick={() => set('clauses', form.clauses.filter((_: any, j: number) => j !== i))}
                      >
                        Remove
                      </button>
                    </div>
                    <p>{c.content.slice(0, 110)}{c.content.length > 110 ? '…' : ''}</p>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>

        {/* Right Column: Add Custom Clause + Special Conditions */}
        <div className="cl-clauses-col">
          <div className="cl-clause-panel">
            <div className="cl-clause-panel-head">
              <span>Add Custom Clause</span>
              <button
                type="button"
                className="pms-act-btn pms-act-btn--primary cl-clause-btn"
                disabled={!customTitle.trim() || !customContent.trim()}
                onClick={addCustom}
              >
                Add Clause
              </button>
            </div>
            <div className="cl-custom-body">
              <div className="form-field">
                <label>Title</label>
                <input
                  placeholder="e.g. Subletting Restriction"
                  value={customTitle}
                  onChange={(e) => setCustomTitle(e.target.value)}
                />
              </div>
              <div className="form-field">
                <label>Content</label>
                <textarea
                  placeholder="Enter clause details…"
                  rows={2}
                  value={customContent}
                  onChange={(e) => setCustomContent(e.target.value)}
                />
              </div>
            </div>
          </div>

          <div className="cl-clause-panel" style={{ flex: 1 }}>
            <div className="cl-clause-panel-head">
              <span>Special Conditions</span>
            </div>
            <div className="cl-custom-body">
              <div className="form-field" style={{ flex: 1 }}>
                <textarea
                  placeholder="Any special conditions not covered by standard clauses…"
                  rows={3}
                  value={form.specialConditions}
                  onChange={(e) => set('specialConditions', e.target.value)}
                  style={{ minHeight: 74, resize: 'none' }}
                />
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
