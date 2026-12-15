import { useMemo } from 'react';
import { Check, X } from 'lucide-react';

export interface PasswordPolicyRules {
  minLength?: number;
  requireUppercase?: boolean;
  requireLowercase?: boolean;
  requireNumber?: boolean;
  requireSpecial?: boolean;
}

interface PasswordStrengthMeterProps {
  password: string;
  policy?: PasswordPolicyRules;
  showRules?: boolean;
}

interface StrengthRule {
  label: string;
  test: (pw: string) => boolean;
}

const STRENGTH_LEVELS = [
  { label: 'Very Weak', color: 'var(--danger)' },
  { label: 'Weak', color: '#ef6c00' },
  { label: 'Fair', color: '#f9a825' },
  { label: 'Good', color: '#7cb342' },
  { label: 'Strong', color: 'var(--success)' },
];

export default function PasswordStrengthMeter({
  password,
  policy,
  showRules = true,
}: PasswordStrengthMeterProps) {
  const minLength = policy?.minLength ?? 8;
  const requireUppercase = policy?.requireUppercase ?? true;
  const requireLowercase = policy?.requireLowercase ?? true;
  const requireNumber = policy?.requireNumber ?? true;
  const requireSpecial = policy?.requireSpecial ?? true;

  const { results, level, filledPercent } = useMemo(() => {
    const activeRules: StrengthRule[] = [
      { label: `At least ${minLength} characters`, test: (pw) => pw.length >= minLength },
    ];
    if (requireUppercase) {
      activeRules.push({ label: 'Uppercase letter (A-Z)', test: (pw) => /[A-Z]/.test(pw) });
    }
    if (requireLowercase) {
      activeRules.push({ label: 'Lowercase letter (a-z)', test: (pw) => /[a-z]/.test(pw) });
    }
    if (requireNumber) {
      activeRules.push({ label: 'Number (0-9)', test: (pw) => /[0-9]/.test(pw) });
    }
    if (requireSpecial) {
      activeRules.push({ label: 'Special character (!@#$...)', test: (pw) => /[^A-Za-z0-9]/.test(pw) });
    }

    const results = activeRules.map((rule) => ({
      ...rule,
      passed: rule.test(password),
    }));
    const passedCount = results.filter((r) => r.passed).length;
    const ratio = activeRules.length > 0 ? passedCount / activeRules.length : 1;
    const levelIdx = Math.min(
      STRENGTH_LEVELS.length - 1,
      Math.floor(ratio * (STRENGTH_LEVELS.length - 1)),
    );
    const level = STRENGTH_LEVELS[levelIdx];
    return {
      results,
      level,
      filledPercent: ratio * 100,
    };
  }, [password, minLength, requireUppercase, requireLowercase, requireNumber, requireSpecial]);

  if (!password) return null;

  return (
    <div className="pw-strength">
      {/* Strength bar */}
      <div className="pw-strength-bar">
        <div
          className="pw-strength-fill"
          style={{
            width: `${filledPercent}%`,
            background: level.color,
          }}
        />
      </div>

      {/* Label */}
      <div className="pw-strength-label" style={{ color: level.color }}>
        {level.label}
      </div>

      {/* Rules checklist */}
      {showRules && (
        <ul className="pw-strength-rules">
          {results.map((r) => (
            <li key={r.label} className={r.passed ? 'passed' : ''}>
              {r.passed
                ? <Check size={12} style={{ color: 'var(--success)' }} />
                : <X size={12} style={{ color: 'var(--text-muted)' }} />
              }
              <span>{r.label}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
