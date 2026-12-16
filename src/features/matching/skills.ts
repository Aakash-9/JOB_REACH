// Curated skill dictionary: canonical name → aliases (lowercase). Deterministic and easy to extend.
// ponytail: a dictionary misses niche skills; add entries here (or an LLM extraction step) when that matters.
const SKILLS: Record<string, string[]> = {
  // languages
  JavaScript: ["javascript", "ecmascript", "es6"],
  TypeScript: ["typescript"],
  Python: ["python"],
  Java: ["java"],
  Kotlin: ["kotlin"],
  Swift: ["swift", "swiftui"],
  "Objective-C": ["objective-c"],
  Go: ["golang"],
  Rust: ["rust"],
  "C++": ["c++", "cpp"],
  "C#": ["c#", "csharp"],
  Ruby: ["ruby"],
  PHP: ["php"],
  Scala: ["scala"],
  Elixir: ["elixir"],
  Dart: ["dart"],
  SQL: ["sql"],
  Bash: ["bash", "shell scripting"],
  // web / mobile
  React: ["react", "react.js", "reactjs"],
  "React Native": ["react native"],
  "Next.js": ["next.js", "nextjs"],
  Vue: ["vue", "vue.js", "vuejs"],
  Angular: ["angular"],
  Svelte: ["svelte"],
  "Node.js": ["node.js", "nodejs", "node"],
  Express: ["express.js", "expressjs"],
  Django: ["django"],
  Flask: ["flask"],
  FastAPI: ["fastapi"],
  "Ruby on Rails": ["rails", "ruby on rails"],
  "Spring Boot": ["spring boot", "spring framework"],
  ".NET": [".net", "asp.net", "dotnet"],
  Flutter: ["flutter"],
  Android: ["android"],
  iOS: ["ios"],
  HTML: ["html", "html5"],
  CSS: ["css", "css3", "sass", "scss"],
  "Tailwind CSS": ["tailwind", "tailwindcss"],
  GraphQL: ["graphql"],
  "REST APIs": ["rest api", "rest apis", "restful"],
  gRPC: ["grpc"],
  // data / ml
  PostgreSQL: ["postgresql", "postgres"],
  MySQL: ["mysql"],
  MongoDB: ["mongodb", "mongo"],
  Redis: ["redis"],
  Elasticsearch: ["elasticsearch", "opensearch"],
  Kafka: ["kafka"],
  Spark: ["spark", "pyspark"],
  Airflow: ["airflow"],
  dbt: ["dbt"],
  Snowflake: ["snowflake"],
  BigQuery: ["bigquery"],
  Pandas: ["pandas"],
  NumPy: ["numpy"],
  "scikit-learn": ["scikit-learn", "sklearn"],
  PyTorch: ["pytorch"],
  TensorFlow: ["tensorflow"],
  "Machine Learning": ["machine learning", "ml models", "ml engineering"],
  "Deep Learning": ["deep learning", "neural networks"],
  LLMs: ["llm", "llms", "large language models", "generative ai", "genai"],
  NLP: ["nlp", "natural language processing"],
  "Computer Vision": ["computer vision"],
  "Data Analysis": ["data analysis", "data analytics"],
  Statistics: ["statistics", "statistical"],
  Tableau: ["tableau"],
  "Power BI": ["power bi", "powerbi"],
  Excel: ["excel", "spreadsheets"],
  Looker: ["looker"],
  // infra
  AWS: ["aws", "amazon web services"],
  GCP: ["gcp", "google cloud"],
  Azure: ["azure"],
  Docker: ["docker"],
  Kubernetes: ["kubernetes", "k8s"],
  Terraform: ["terraform"],
  Linux: ["linux"],
  "CI/CD": ["ci/cd", "continuous integration", "github actions", "jenkins"],
  Git: ["git"],
  Microservices: ["microservices", "microservice"],
  "Distributed Systems": ["distributed systems"],
  Security: ["application security", "appsec", "cybersecurity", "security engineering"],
  // product / design
  Figma: ["figma"],
  Sketch: ["sketch"],
  "Design Systems": ["design systems", "design system"],
  Prototyping: ["prototyping", "prototypes"],
  "User Research": ["user research", "usability testing"],
  "UX Design": ["ux", "user experience", "interaction design"],
  "UI Design": ["ui design", "visual design"],
  "Motion Design": ["motion design", "animation"],
  "Product Management": ["product management", "product roadmap", "roadmapping"],
  "A/B Testing": ["a/b testing", "experimentation"],
  Agile: ["agile", "scrum"],
  // go-to-market
  Salesforce: ["salesforce"],
  HubSpot: ["hubspot"],
  SEO: ["seo"],
  "Content Marketing": ["content marketing"],
  "B2B Sales": ["b2b sales", "enterprise sales"],
  "Customer Success": ["customer success"],
  Communication: ["communication skills", "written communication"],
};

interface Matcher {
  name: string;
  re: RegExp;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");

const MATCHERS: Matcher[] = Object.entries(SKILLS).map(([name, aliases]) => ({
  name,
  // word-ish boundaries that also respect symbols like C++, C#, .NET, Node.js
  re: new RegExp(`(?<![a-z0-9+#])(?:${[...(name === "Go" ? [] : [name.toLowerCase()]), ...aliases].map(escape).join("|")})(?![a-z0-9+#])`, "i"),
}));

// "Go" as a bare word is too ambiguous ("go-to-market"); only the capitalised language name in a list counts.
const GO_LANG = /(?:^|[\s,(/])Go(?:[\s,)/]|$)(?!-)/;

/** Canonical skills mentioned in a text. */
export function findSkills(text: string): string[] {
  const out = MATCHERS.filter((m) => m.re.test(text)).map((m) => m.name);
  if (!out.includes("Go") && GO_LANG.test(text)) out.push("Go");
  if (out.includes("React") && !/react(?!\s*native)/i.test(text)) out.splice(out.indexOf("React"), 1);
  return out;
}

/** Maps a user-typed skill onto the dictionary name when we know it, otherwise keeps it as typed. */
export function canonicalSkill(raw: string): string {
  const s = raw.trim();
  const hit = MATCHERS.find((m) => m.re.test(s) && s.length <= m.name.length + 12);
  return hit ? hit.name : s;
}

export const ALL_SKILLS = Object.keys(SKILLS);
