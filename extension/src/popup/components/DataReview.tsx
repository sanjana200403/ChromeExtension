import type { ResumeData } from '@/core/types';

/** Read-only summary of the parsed resume so the user can sanity-check before autofill. */
export function DataReview({ resume }: { resume: ResumeData }) {
  const loc = [resume.location?.city, resume.location?.state, resume.location?.country]
    .filter(Boolean)
    .join(', ');

  return (
    <div className="card">
      <Row k="Name" v={resume.name} />
      <Row k="Email" v={resume.email} />
      <Row k="Phone" v={resume.phone} />
      <Row k="Location" v={loc} />
      <Row k="LinkedIn" v={resume.links?.linkedin} />
      <Row k="GitHub" v={resume.links?.github} />
      <Row k="Experience" v={`${resume.experience?.length ?? 0} role(s)`} />
      <Row k="Education" v={`${resume.education?.length ?? 0} entry(ies)`} />
      <Row k="Skills" v={`${resume.skills?.length ?? 0} skills`} />
    </div>
  );
}

function Row({ k, v }: { k: string; v?: string }) {
  if (!v) return null;
  return (
    <div className="row">
      <span className="k">{k}</span>
      <span className="v">{v}</span>
    </div>
  );
}
