import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { format } from 'date-fns';
import {
  useGetAnnouncementsQuery,
  useMarkAnnouncementReadMutation,
  useGetPollsQuery,
  useVotePollMutation,
  useGetComplaintsQuery,
  useSubmitComplaintMutation,
  useRateComplaintMutation,
} from '../../store/api/communityApi';
import { TableScrollWrapper } from '../admin/BillingPage/components/TableScrollWrapper';
import toast from 'react-hot-toast';
import {
  Megaphone,
  MessageSquare,
  Pin,
  Eye,
  CheckCircle2,
  Star,
  ChevronDown,
  ChevronUp,
  X,
} from 'lucide-react';
import '../admin/BillingPage/BillingPage.css';

const CATEGORIES = ['noise', 'cleanliness', 'neighbor', 'management', 'facility', 'other'];

export default function PortalCommunity() {
  const navigate = useNavigate();
  const [tab, setTab] = useState<'announcements' | 'polls' | 'complaints'>('announcements');
  const [expandedAnn, setExpandedAnn] = useState<string | null>(null);
  const [showComplaintForm, setShowComplaintForm] = useState(false);
  const [ratingId, setRatingId] = useState<string | null>(null);
  const [ratingScore, setRatingScore] = useState(0);

  const { data: annResult } = useGetAnnouncementsQuery();
  const [markRead] = useMarkAnnouncementReadMutation();
  const { data: polls } = useGetPollsQuery();
  const [votePoll] = useVotePollMutation();
  const { data: complaints } = useGetComplaintsQuery();
  const [submitComplaint, { isLoading: isSubmitting }] = useSubmitComplaintMutation();
  const [rateComplaint] = useRateComplaintMutation();

  const [complaintForm, setComplaintForm] = useState({
    category: 'other',
    title: '',
    description: '',
    isAnonymous: false,
  });
  const [pollSelections, setPollSelections] = useState<Record<string, string[]>>({});

  const announcements = (annResult?.data ?? []) as Array<Record<string, any>>;
  const pollList = (polls ?? []) as Array<Record<string, any>>;
  const complaintList = (complaints ?? []) as Array<Record<string, any>>;

  const handleExpandAnnouncement = (id: string, isRead: boolean) => {
    setExpandedAnn(expandedAnn === id ? null : id);
    if (!isRead) markRead(id);
  };

  const handleVote = async (pollId: string) => {
    const selected = pollSelections[pollId];
    if (!selected?.length) {
      toast.error('Select an option');
      return;
    }
    try {
      await votePoll({ pollId, optionIds: selected }).unwrap();
      toast.success('Vote submitted');
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      toast.error(_errObj.data?.errors?.[0]?.message || 'Failed to vote');
    }
  };

  const handleSubmitComplaint = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!complaintForm.title.trim() || !complaintForm.description.trim()) return;
    try {
      await submitComplaint(complaintForm).unwrap();
      toast.success('Complaint submitted');
      setShowComplaintForm(false);
      setComplaintForm({ category: 'other', title: '', description: '', isAnonymous: false });
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      toast.error(_errObj.data?.errors?.[0]?.message || 'Failed to submit');
    }
  };

  const handleRate = async () => {
    if (!ratingId || !ratingScore) return;
    try {
      await rateComplaint({ id: ratingId, satisfactionScore: ratingScore }).unwrap();
      toast.success('Thank you for your feedback');
      setRatingId(null);
      setRatingScore(0);
    } catch {
      toast.error('Failed to rate');
    }
  };

  return (
    <div className="billing-page">
      {/* Header — identical to Main PMS */}
      <div className="page-header">
        <div className="page-title-row">
          <div className="page-icon-lg">
            <Megaphone size={22} />
          </div>
          <div>
            <h1>Community</h1>
            <p>
              {tab === 'announcements'
                ? `${announcements.length} total`
                : tab === 'polls'
                  ? `${pollList.length} total`
                  : `${complaintList.length} total`}
            </p>
          </div>
        </div>
        <div className="pms-action-bar">
          {tab === 'complaints' && (
            <button
              type="button"
              className="pms-act-btn pms-act-btn--primary"
              onClick={() => setShowComplaintForm(true)}
            >
              New
            </button>
          )}
          <button
            type="button"
            className="pms-act-btn pms-act-btn--outline"
            onClick={() => navigate('/portal')}
          >
            Close
          </button>
        </div>
      </div>

      {/* Segmented Tab Bar (Announcements | Polls | Complaints) — matches Invoices mobile/desktop standard */}
      <div className="portal-segmented-tabs portal-segmented-tabs--3" role="tablist" aria-label="Community sections">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'announcements'}
          className={`portal-seg-tab${tab === 'announcements' ? ' active' : ''}`}
          onClick={() => setTab('announcements')}
        >
          Announcements
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'polls'}
          className={`portal-seg-tab${tab === 'polls' ? ' active' : ''}`}
          onClick={() => setTab('polls')}
        >
          Polls
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'complaints'}
          className={`portal-seg-tab${tab === 'complaints' ? ' active' : ''}`}
          onClick={() => setTab('complaints')}
        >
          Complaints
        </button>
      </div>

      {/* Announcements */}
      {tab === 'announcements' && (
        announcements.length === 0 ? (
          <div className="billing-table-wrap">
            <div className="billing-empty">No announcements available.</div>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {announcements.map((a) => {
              const isExpanded = expandedAnn === a.id;
              return (
                <div
                  key={a.id}
                  className="portal-dash-card"
                  style={{ cursor: 'pointer' }}
                  onClick={() => handleExpandAnnouncement(a.id, a.isRead)}
                >
                  <div className="portal-dash-card-head" style={{ flexWrap: 'wrap', gap: 8 }}>
                    <div className="portal-dash-card-title" style={{ minWidth: 0, flex: '1 1 180px' }}>
                      {a.isPinned && <Pin size={14} style={{ flexShrink: 0 }} />}
                      <h3 style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {a.title}
                      </h3>
                      {!a.isRead && (
                        <span
                          style={{
                            width: 7,
                            height: 7,
                            borderRadius: '50%',
                            background: 'var(--accent)',
                            flexShrink: 0,
                          }}
                        />
                      )}
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                      <span className="inv-status inv-status--issued">{a.category}</span>
                      <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                        {a.publishedAt ? format(new Date(a.publishedAt), 'dd MMM yyyy') : '—'}
                      </span>
                      {isExpanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                    </div>
                  </div>
                  <div className="portal-dash-card-body" style={{ fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
                    {isExpanded ? (
                      <div onClick={(e) => e.stopPropagation()}>
                        <p style={{ margin: 0, whiteSpace: 'pre-wrap', color: 'var(--text-primary)' }}>{a.content}</p>
                        <div style={{ marginTop: 10, fontSize: 12, color: 'var(--text-muted)', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                          <Eye size={13} /> {a.viewCount} views
                        </div>
                      </div>
                    ) : (
                      <p style={{ margin: 0 }}>{a.preview}</p>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )
      )}

      {/* Polls */}
      {tab === 'polls' && (
        pollList.length === 0 ? (
          <div className="billing-table-wrap">
            <div className="billing-empty">No active polls.</div>
          </div>
        ) : (
          <div className="portal-dash-grid">
            {pollList.map((poll) => {
              const userVoted = !!poll.userVote;
              const showResults = poll.canViewResults;
              return (
                <div key={poll.id} className="portal-dash-card">
                  <div className="portal-dash-card-head">
                    <div className="portal-dash-card-title">
                      <h3>{poll.title}</h3>
                    </div>
                    <span className={`inv-status inv-status--${poll.isEnded ? 'draft' : 'paid'}`}>
                      {poll.isEnded ? 'Ended' : 'Active'}
                    </span>
                  </div>
                  <div className="portal-dash-card-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                    {poll.description && (
                      <p style={{ margin: 0, fontSize: '0.83rem', color: 'var(--text-secondary)' }}>
                        {poll.description}
                      </p>
                    )}
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                      {(poll.options ?? []).map((opt: any) => {
                        const isSelected =
                          pollSelections[poll.id]?.includes(opt.id) || poll.userVote?.includes(opt.id);
                        const pct =
                          showResults && poll.totalVotes > 0
                            ? Math.round((opt.voteCount / poll.totalVotes) * 100)
                            : 0;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            className={`portal-ticket-row`}
                            style={{
                              width: '100%',
                              textAlign: 'left',
                              background: isSelected ? 'rgba(16, 185, 129, 0.1)' : 'transparent',
                              borderColor: isSelected ? 'var(--accent)' : 'var(--border)',
                              fontFamily: 'inherit',
                            }}
                            onClick={() => {
                              if (userVoted || poll.isEnded) return;
                              setPollSelections((prev) => {
                                const current = prev[poll.id] || [];
                                if (poll.pollType === 'single') return { ...prev, [poll.id]: [opt.id] };
                                return {
                                  ...prev,
                                  [poll.id]: current.includes(opt.id)
                                    ? current.filter((x) => x !== opt.id)
                                    : [...current, opt.id],
                                };
                              });
                            }}
                          >
                            <span style={{ fontSize: '0.84rem', color: 'var(--text-primary)' }}>{opt.text}</span>
                            {showResults && (
                              <span style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--accent)' }}>
                                {pct}%
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', paddingTop: 6 }}>
                      <span className="portal-kpi-meta">{poll.totalVotes} votes</span>
                      {!userVoted && !poll.isEnded && (
                        <button
                          type="button"
                          className="pms-act-btn pms-act-btn--primary"
                          style={{ height: 28, padding: '0 12px', fontSize: '0.76rem' }}
                          disabled={!pollSelections[poll.id]?.length}
                          onClick={() => handleVote(poll.id)}
                        >
                          Vote
                        </button>
                      )}
                      {userVoted && (
                        <span className="portal-kpi-badge is-success">
                          <CheckCircle2 size={11} /> Voted
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )
      )}

      {/* Complaints — Standard PMS Table */}
      {tab === 'complaints' && (
        <div className="billing-table-wrap">
          <TableScrollWrapper>
            <table className="billing-table portal-mobile-cards">
              <thead>
                <tr>
                  <th style={{ width: 130 }}>Category</th>
                  <th>Title</th>
                  <th className="text-center" style={{ width: 120 }}>Status</th>
                  <th className="text-right" style={{ width: 140 }}>Rating</th>
                </tr>
              </thead>
              <tbody>
                {complaintList.length === 0 ? (
                  <tr>
                    <td colSpan={4}>
                      <div className="billing-empty">No complaints submitted.</div>
                    </td>
                  </tr>
                ) : (
                  complaintList.map((c) => (
                    <tr key={c.id}>
                      <td data-label="Category">
                        <span className="inv-status inv-status--issued" style={{ textTransform: 'capitalize' }}>
                          {c.category}
                        </span>
                      </td>
                      <td className="pmc-primary">
                        <div className="cell-primary">{c.title}</div>
                        <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{c.description}</div>
                        {c.response && (
                          <div style={{ fontSize: 12, color: 'var(--accent)', marginTop: 4 }}>
                            Response: {c.response}
                          </div>
                        )}
                      </td>
                      <td className="text-center pmc-status">
                        <span className={`inv-status inv-status--${c.status === 'resolved' ? 'paid' : 'partially_paid'}`}>
                          {c.status}
                        </span>
                      </td>
                      <td className="text-right" data-label="Rating">
                        {c.satisfactionScore ? (
                          <div style={{ display: 'inline-flex', gap: 2 }}>
                            {Array.from({ length: 5 }).map((_, i) => (
                              <Star
                                key={i}
                                size={13}
                                fill={i < c.satisfactionScore ? 'var(--warning)' : 'none'}
                                color={i < c.satisfactionScore ? 'var(--warning)' : 'var(--text-muted)'}
                              />
                            ))}
                          </div>
                        ) : c.status === 'resolved' ? (
                          <button
                            type="button"
                            className="pms-act-btn pms-act-btn--outline"
                            style={{ height: 26, padding: '0 9px', fontSize: '0.74rem' }}
                            onClick={() => {
                              setRatingId(c.id);
                              setRatingScore(0);
                            }}
                          >
                            <Star size={12} /> Rate
                          </button>
                        ) : (
                          <span className="text-muted">—</span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </TableScrollWrapper>
        </div>
      )}

      {/* New Complaint Modal */}
      {showComplaintForm && (
        <div className="portal-inv-overlay" onClick={() => setShowComplaintForm(false)}>
          <div className="portal-inv-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
            <div className="portal-inv-modal-head">
              <div className="portal-inv-modal-title-wrap">
                <div className="portal-inv-modal-icon">
                  <MessageSquare size={18} />
                </div>
                <div>
                  <div className="portal-inv-modal-title-row">
                    <h2>Submit Complaint / Feedback</h2>
                  </div>
                  <p className="portal-inv-modal-sub">Share an issue or suggestion with property management</p>
                </div>
              </div>
              <button type="button" className="portal-inv-modal-close" onClick={() => setShowComplaintForm(false)}>
                <X size={16} />
              </button>
            </div>
            <form onSubmit={handleSubmitComplaint}>
              <div className="portal-inv-modal-body">
                <div className="portal-modal-row">
                  <div className="portal-modal-field">
                    <label>Category <span style={{ color: '#ef4444' }}>*</span></label>
                    <select
                      value={complaintForm.category}
                      onChange={(e) => setComplaintForm((f) => ({ ...f, category: e.target.value }))}
                    >
                      {CATEGORIES.map((c) => (
                        <option key={c} value={c}>
                          {c.charAt(0).toUpperCase() + c.slice(1)}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="portal-modal-field">
                    <label>Title <span style={{ color: '#ef4444' }}>*</span></label>
                    <input
                      type="text"
                      required
                      value={complaintForm.title}
                      onChange={(e) => setComplaintForm((f) => ({ ...f, title: e.target.value }))}
                      placeholder="Brief title"
                    />
                  </div>
                </div>
                <div className="portal-modal-field">
                  <label>Description <span style={{ color: '#ef4444' }}>*</span></label>
                  <textarea
                    rows={4}
                    required
                    value={complaintForm.description}
                    onChange={(e) => setComplaintForm((f) => ({ ...f, description: e.target.value }))}
                    placeholder="Describe your feedback in detail…"
                  />
                </div>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: '0.83rem', color: 'var(--text-secondary)', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={complaintForm.isAnonymous}
                    onChange={(e) => setComplaintForm((f) => ({ ...f, isAnonymous: e.target.checked }))}
                  />
                  Submit anonymously
                </label>
              </div>
              <div className="portal-inv-modal-foot">
                <button type="button" className="pms-act-btn pms-act-btn--outline" onClick={() => setShowComplaintForm(false)}>
                  Cancel
                </button>
                <button type="submit" className="pms-act-btn pms-act-btn--primary" disabled={isSubmitting}>
                  {isSubmitting ? 'Submitting…' : 'Submit'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Rating Modal */}
      {ratingId && (
        <div className="portal-inv-overlay" onClick={() => setRatingId(null)}>
          <div className="portal-inv-modal" style={{ maxWidth: 400 }} onClick={(e) => e.stopPropagation()}>
            <div className="portal-inv-modal-head">
              <div className="portal-inv-modal-title-wrap">
                <div className="portal-inv-modal-icon">
                  <Star size={18} />
                </div>
                <div>
                  <div className="portal-inv-modal-title-row">
                    <h2>Rate Response</h2>
                  </div>
                  <p className="portal-inv-modal-sub">How satisfied are you with the response?</p>
                </div>
              </div>
              <button type="button" className="portal-inv-modal-close" onClick={() => setRatingId(null)}>
                <X size={16} />
              </button>
            </div>
            <div className="portal-inv-modal-body" style={{ alignItems: 'center', padding: '22px 20px' }}>
              <div style={{ display: 'flex', gap: 8 }}>
                {Array.from({ length: 5 }).map((_, i) => (
                  <button
                    key={i}
                    type="button"
                    style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 4 }}
                    onClick={() => setRatingScore(i + 1)}
                  >
                    <Star
                      size={30}
                      fill={i < ratingScore ? 'var(--warning)' : 'none'}
                      color={i < ratingScore ? 'var(--warning)' : 'var(--text-muted)'}
                    />
                  </button>
                ))}
              </div>
            </div>
            <div className="portal-inv-modal-foot">
              <button type="button" className="pms-act-btn pms-act-btn--outline" onClick={() => setRatingId(null)}>
                Cancel
              </button>
              <button type="button" className="pms-act-btn pms-act-btn--primary" disabled={!ratingScore} onClick={handleRate}>
                Submit Rating
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
