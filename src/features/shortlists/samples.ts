import "server-only";
import crypto from "node:crypto";
import { get, nowIso, run, tx } from "@/lib/db";

// Labelled demo candidates so a shortlist can be shown on one laptop. Invented people, no real employers.
// They cannot sign in (no usable password) and are removed with one click.

interface Sample { name: string; headline: string; years: number; roles: string[]; places: string[]; skills: string[]; resume: string }

const SAMPLES: Sample[] = [
  {
    name: "Ananya (sample)", headline: "Product Manager", years: 5, roles: ["Product Manager", "Senior Product Manager"], places: ["Bengaluru"],
    skills: ["Product Management", "SQL", "A/B Testing", "Data Analysis", "Agile"],
    resume: `Product Manager, payments startup, 2021-now
• Led product management for a UPI checkout used by 2 million monthly shoppers, lifting success rate by 4 points
• Ran 30+ A/B testing experiments on onboarding and cut drop-off by 18%
• Wrote SQL to size opportunities and set the quarterly product roadmap with engineering and design
Associate Product Manager, lending app, 2019-2021
• Shipped KYC flows with an agile team of 8 and reduced approval time from 2 days to 6 hours`,
  },
  {
    name: "Rohan (sample)", headline: "Data Analyst", years: 3, roles: ["Data Analyst", "Business Analyst"], places: ["Bengaluru", "Pune"],
    skills: ["SQL", "Python", "Tableau", "Excel", "Statistics"],
    resume: `Data Analyst, fintech, 2022-now
• Built Tableau dashboards for finance leadership covering 40 KPIs, replacing 12 weekly spreadsheets
• Wrote SQL and Python models that forecast monthly revenue within 3% error
• Used statistics to find the drivers of churn and shaped a retention offer that saved 9% of at-risk accounts
Analyst intern, retail chain, 2021-2022
• Automated Excel reporting for 120 stores, saving the team 10 hours a week`,
  },
  {
    name: "Meera (sample)", headline: "Backend Engineer", years: 6, roles: ["Backend Engineer", "Software Engineer"], places: ["Remote"],
    skills: ["Golang", "Java", "PostgreSQL", "Kubernetes", "Distributed Systems", "Kafka", "AWS"],
    resume: `Senior Backend Engineer, logistics platform, 2020-now
• Designed distributed systems in Go that route 1.5 million deliveries a day at p99 under 80 ms
• Moved 40 services to Kubernetes on AWS and cut infrastructure cost by 22%
• Built a Kafka event pipeline that replaced nightly batch jobs with real-time updates
Software Engineer, SaaS company, 2018-2020
• Wrote Java services on PostgreSQL for billing, handling 300k invoices a month`,
  },
  {
    name: "Kabir (sample)", headline: "Full Stack Engineer", years: 4, roles: ["Full Stack Engineer", "Frontend Engineer"], places: ["Remote", "Bengaluru"],
    skills: ["React", "TypeScript", "Node.js", "GraphQL", "PostgreSQL", "Next.js"],
    resume: `Full Stack Engineer, developer tools startup, 2021-now
• Built a React and TypeScript dashboard used by 15,000 developers daily
• Wrote a GraphQL API layer on Node.js and PostgreSQL, cutting page load time by 35%
• Moved the marketing site to Next.js and doubled organic sign-ups in 6 months
Frontend Engineer, e-commerce, 2020-2021
• Created a design system of 60 components shared across 4 product teams`,
  },
  {
    name: "Sara (sample)", headline: "Product Designer", years: 5, roles: ["Product Designer", "Senior Product Designer"], places: ["Remote"],
    skills: ["Figma", "Design Systems", "Prototyping", "User Research", "Interaction Design"],
    resume: `Product Designer, fintech, 2021-now
• Led the design system in Figma used by 30 designers and engineers across 5 squads
• Ran user research with 50 small-business owners and redesigned invoicing, raising completion by 21%
• Built interactive prototypes to test card controls before engineering started
Designer, agency, 2019-2021
• Delivered interaction design for 12 mobile apps from first sketch to launch`,
  },
  {
    name: "Arjun (sample)", headline: "Account Executive", years: 4, roles: ["Account Executive", "Enterprise Account Executive"], places: ["Bengaluru"],
    skills: ["Enterprise Sales", "B2B Sales", "Salesforce", "Customer Success"],
    resume: `Account Executive, B2B SaaS, 2021-now
• Closed 1.4 crore in new annual revenue in enterprise sales, 128% of quota
• Ran B2B sales cycles with CFOs at 25 mid-market companies, average deal size up 40%
• Kept pipeline hygiene in Salesforce and forecast within 5% each quarter
Sales Development Rep, HR tech, 2020-2021
• Booked 180 qualified meetings and moved to customer success handoffs for top accounts`,
  },
];

export const countSamples = () => get<{ n: number }>("SELECT COUNT(*) AS n FROM users WHERE is_sample = 1")!.n;

export function addSamples(): number {
  if (countSamples()) return 0;
  tx(() => {
    SAMPLES.forEach((s, i) => {
      const now = nowIso();
      const { lastId: id } = run(
        "INSERT INTO users (email, name, password_hash, created_at, is_sample) VALUES (?, ?, ?, ?, 1)",
        `sample-${i + 1}@sample.jobreach.invalid`, s.name, `none$${crypto.randomBytes(8).toString("hex")}`, now, // no usable password
      );
      run(
        `INSERT INTO candidate_profiles (user_id, headline, skills, years_experience, preferred_roles, preferred_locations, use_resume_for_matching,
           use_resume_for_outreach, open_to_shortlists, updated_at) VALUES (?, ?, ?, ?, ?, ?, 1, 1, 1, ?)`,
        id, s.headline, JSON.stringify(s.skills), s.years, JSON.stringify(s.roles), JSON.stringify(s.places), now,
      );
      run(
        "INSERT INTO resumes (user_id, filename, mime_type, size_bytes, storage_path, extracted_text, is_active, created_at) VALUES (?, 'sample-resume.txt', 'text/plain', ?, '', ?, 1, ?)",
        id, s.resume.length, s.resume, now,
      );
    });
  });
  return SAMPLES.length;
}

export const removeSamples = () => run("DELETE FROM users WHERE is_sample = 1").changes;
