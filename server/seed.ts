import { db, hashPassword } from './db.ts';

export function seedDatabaseIfEmpty(): void {
  const roleCount = (db.prepare('SELECT COUNT(*) as c FROM user_roles').get() as { c: number }).c;
  if (roleCount > 0) return;

  const tx = db.transaction(() => {
    const insertRole = db.prepare(
      'INSERT INTO user_roles (role_key, display_name, permissions_json) VALUES (?, ?, ?)'
    );
    const adminRoleId = Number(insertRole.run('admin', 'Admin', JSON.stringify(['*'])).lastInsertRowid);
    const mainTrainerRoleId = Number(insertRole.run('main_trainer', 'Main Trainer', JSON.stringify(['batches:assigned', 'learners:assigned', 'sessions:manage', 'attendance:manage', 'progress:manage', 'assignments:manage', 'assessments:manage'])).lastInsertRowid);
    const coTrainerRoleId = Number(insertRole.run('co_trainer', 'Co-Trainer', JSON.stringify(['batches:assigned', 'learners:assigned', 'sessions:participate', 'topics:co_teach', 'progress:remarks'])).lastInsertRowid);
    const mentorRoleId = Number(insertRole.run('mentor', 'Mentor', JSON.stringify(['learners:assigned', 'followups:manage', 'missed_topics:view'])).lastInsertRowid);
    const studentRoleId = Number(insertRole.run('student', 'Student / Learner', JSON.stringify(['self:read', 'assignments:submit'])).lastInsertRowid);

    const demoPassHash = hashPassword('CodiLearn@2026');
    const insertUser = db.prepare(
      'INSERT INTO users (email, password_hash, full_name, role_id, is_active, last_login_at) VALUES (?, ?, ?, ?, 1, ?)'
    );

    const adminUserId = Number(insertUser.run('admin@codilearn.com', demoPassHash, 'Ananya Rao', adminRoleId, '2026-12-17 09:15:00').lastInsertRowid);
    const karthikUserId = Number(insertUser.run('karthik@codilearn.com', demoPassHash, 'Karthik Varma', mainTrainerRoleId, '2026-12-17 08:40:00').lastInsertRowid);
    const priyaUserId = Number(insertUser.run('priya@codilearn.com', demoPassHash, 'Priya Nair', mainTrainerRoleId, '2026-12-16 18:10:00').lastInsertRowid);
    const raviUserId = Number(insertUser.run('ravi@codilearn.com', demoPassHash, 'Ravi Teja', coTrainerRoleId, '2026-12-17 08:50:00').lastInsertRowid);
    const meeraUserId = Number(insertUser.run('meera@codilearn.com', demoPassHash, 'Meera Krishnan', coTrainerRoleId, '2026-12-16 17:00:00').lastInsertRowid);
    const sanjayUserId = Number(insertUser.run('sanjay@codilearn.com', demoPassHash, 'Sanjay Kulkarni', mentorRoleId, '2026-12-17 09:05:00').lastInsertRowid);
    const divyaMentorUserId = Number(insertUser.run('divya.mentor@codilearn.com', demoPassHash, 'Divya Deshmukh', mentorRoleId, '2026-12-15 14:20:00').lastInsertRowid);

    // Trainers & Co-Trainers
    const insertTrainer = db.prepare(
      `INSERT INTO trainers (user_id, trainer_code, trainer_type, full_name, email, phone, specialization, experience_years, joining_date, bio, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Active')`
    );
    const karthikTrainerId = Number(insertTrainer.run(karthikUserId, 'TRN-001', 'main_trainer', 'Karthik Varma', 'karthik@codilearn.com', '+91 98480 11223', 'AI, Deep Learning & Agentic Systems', 8.5, '2023-03-10', 'Principal AI Architect focusing on LLMs and multi-agent pipelines.').lastInsertRowid);
    const priyaTrainerId = Number(insertTrainer.run(priyaUserId, 'TRN-002', 'main_trainer', 'Priya Nair', 'priya@codilearn.com', '+91 98450 22334', 'Linux Administration & Cloud Infrastructure', 10, '2022-08-15', 'RHCE certified infrastructure lead and DevOps instructor.').lastInsertRowid);
    const raviTrainerId = Number(insertTrainer.run(raviUserId, 'CTN-001', 'co_trainer', 'Ravi Teja', 'ravi@codilearn.com', '+91 97010 33445', 'Python Labs, SQL & Data Engineering', 4.5, '2024-01-20', 'Leads practical labs, debugging clinics, and project reviews.').lastInsertRowid);
    const meeraTrainerId = Number(insertTrainer.run(meeraUserId, 'CTN-002', 'co_trainer', 'Meera Krishnan', 'meera@codilearn.com', '+91 96110 44556', 'Shell Scripting, Containers & Cloud Labs', 5, '2024-05-01', 'Hands-on Linux and Kubernetes lab facilitator.').lastInsertRowid);

    // Mentors
    const insertMentor = db.prepare(
      `INSERT INTO mentors (user_id, mentor_code, full_name, email, phone, specialization, experience_years, joining_date, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Active')`
    );
    const sanjayMentorId = Number(insertMentor.run(sanjayUserId, 'MNT-001', 'Sanjay Kulkarni', 'sanjay@codilearn.com', '+91 98200 55667', 'Career Readiness & AI Cohort Mentoring', 7, '2023-07-01').lastInsertRowid);
    const divyaMentorId = Number(insertMentor.run(divyaMentorUserId, 'MNT-002', 'Divya Deshmukh', 'divya.mentor@codilearn.com', '+91 99120 66778', 'Student Success & Technical Revision', 5.5, '2024-02-12').lastInsertRowid);

    // Courses & Versioned Syllabi
    const insertCourse = db.prepare(
      'INSERT INTO courses (course_code, name, short_label, description, duration_label, duration_months, course_type, is_active) VALUES (?, ?, ?, ?, ?, ?, ?, 1)'
    );
    const aids12Id = Number(insertCourse.run('AIDS-12M', 'AI & Data Science 12 Months', 'AI-DS 12mo', 'Comprehensive 12-month mastery program in Python, ML, Deep Learning, MLOps, and Applied AI.', '12 Months', 12, 'Flagship Career Track').lastInsertRowid);
    const agenticId = Number(insertCourse.run('AG-AI', 'Agentic AI Engineering', 'Agentic AI', 'Production multi-agent workflows, tool calling, RAG architectures, and evaluation harnesses.', '4 Months', 4, 'Specialty Intensive').lastInsertRowid);
    const aids6Id = Number(insertCourse.run('AIDS-6M', 'AI & Data Science 6 Months', 'AI-DS 6mo', 'Accelerated analytics, statistical modeling, SQL, and applied machine learning.', '6 Months', 6, 'Accelerated Track').lastInsertRowid);
    const linuxId = Number(insertCourse.run('LNX-ADM', 'Linux Administration', 'Linux Admin', 'Enterprise Linux systems administration, security, shell scripting, and networking.', '3 Months', 3, 'Systems Track').lastInsertRowid);
    const cloudId = Number(insertCourse.run('CLD-OPS', 'Cloud Computing & DevOps', 'Cloud', 'AWS & GCP architecture, Terraform, CI/CD, and container orchestration.', '4 Months', 4, 'Infrastructure Track').lastInsertRowid);

    const insertVersion = db.prepare(
      'INSERT INTO course_versions (course_id, version_label, effective_date, changelog, is_default, is_active) VALUES (?, ?, ?, ?, ?, 1)'
    );
    const aids12V1 = Number(insertVersion.run(aids12Id, 'v1.0', '2025-06-01', 'Initial 12-month curriculum', 0).lastInsertRowid);
    const aids12V2 = Number(insertVersion.run(aids12Id, 'v2.0', '2026-09-01', 'Added GenAI & Vector DB modules', 1).lastInsertRowid);
    const agenticV1 = Number(insertVersion.run(agenticId, 'v1.0', '2026-08-15', 'Production Agentic Workflows release', 1).lastInsertRowid);
    const aids6V1 = Number(insertVersion.run(aids6Id, 'v1.0', '2026-01-15', 'Standard 6-month AI-DS track', 1).lastInsertRowid);
    const linuxV1 = Number(insertVersion.run(linuxId, 'v1.0', '2026-03-01', 'RHEL 9 & Ubuntu 24.04 syllabus', 1).lastInsertRowid);
    const cloudV1 = Number(insertVersion.run(cloudId, 'v1.0', '2026-05-01', 'Cloud Operations v1.0', 1).lastInsertRowid);

    const insertModule = db.prepare(
      'INSERT INTO course_modules (course_version_id, sequence_no, title, description, is_active) VALUES (?, ?, ?, ?, 1)'
    );
    const insertTopic = db.prepare(
      `INSERT INTO course_topics (module_id, topic_code, sequence_no, title, description, delivery_type, estimated_minutes, learning_objectives, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)`
    );

    // AI-DS 12mo v2.0 modules & topics
    const mAids1 = Number(insertModule.run(aids12V2, 1, 'Python & Data Foundations', 'Core Python programming, data structures, and NumPy/Pandas.').lastInsertRowid);
    const mAids2 = Number(insertModule.run(aids12V2, 2, 'SQL & Exploratory Analysis', 'Relational querying, window functions, and visual storytelling.').lastInsertRowid);
    const mAids3 = Number(insertModule.run(aids12V2, 3, 'Supervised Machine Learning', 'Regression, trees, boosting, and feature engineering.').lastInsertRowid);
    const mAids4 = Number(insertModule.run(aids12V2, 4, 'Deep Learning & Transformers', 'Neural networks, PyTorch, and attention mechanisms.').lastInsertRowid);

    const tAids1 = Number(insertTopic.run(mAids1, 'PY-101', 1, 'Python Data Structures & Comprehensions', 'Lists, dicts, sets, generators, and clean idiomatic patterns.', 'Theory & Practical', 120, 'Write efficient Python data pipelines').lastInsertRowid);
    const tAids2 = Number(insertTopic.run(mAids1, 'PY-102', 2, 'NumPy Vectorization & Broadcasting', 'Array indexing, broadcasting rules, and linear algebra.', 'Practical', 90, 'Optimize numerical computations').lastInsertRowid);
    const tAids3 = Number(insertTopic.run(mAids1, 'PY-103', 3, 'Pandas DataFrames & Cleaning Lab', 'Merging, grouping, handling missing values, and time series.', 'Practical', 120, 'Clean messy tabular datasets').lastInsertRowid);
    const tAids4 = Number(insertTopic.run(mAids2, 'SQL-201', 1, 'Relational Joins & Aggregations', 'Inner/outer joins, CTEs, and aggregation queries.', 'Theory & Practical', 120, 'Query multi-table operational schemas').lastInsertRowid);
    const tAids5 = Number(insertTopic.run(mAids2, 'SQL-202', 2, 'Window Functions & Cohort Retention', 'ROW_NUMBER, LAG/LEAD, and funnel queries.', 'Practical', 90, 'Perform cohort analytics in SQL').lastInsertRowid);
    const tAids6 = Number(insertTopic.run(mAids3, 'ML-301', 1, 'Linear & Logistic Regression Diagnostics', 'Bias-variance tradeoff, regularization, and ROC curves.', 'Theory & Practical', 120, 'Build and calibrate baseline classifiers').lastInsertRowid);
    const tAids7 = Number(insertTopic.run(mAids3, 'ML-302', 2, 'Gradient Boosting & Hyperparameter Tuning', 'XGBoost, cross-validation, and SHAP explainability.', 'Practical', 120, 'Tune tabular models cleanly').lastInsertRowid);
    const tAids8 = Number(insertTopic.run(mAids4, 'DL-401', 1, 'PyTorch Tensors & Autograd Loop', 'Training loops, optimizers, and loss debugging.', 'Theory & Practical', 120, 'Train custom neural architectures').lastInsertRowid);

    // Also add 1 module in AI-DS 12mo v1.0 for historical version completeness
    const mAidsV1 = Number(insertModule.run(aids12V1, 1, 'Classic Python & Statistics', 'Legacy v1 foundation module').lastInsertRowid);
    insertTopic.run(mAidsV1, 'V1-101', 1, 'Descriptive Statistics & Python Basics', 'Mean, variance, and Python syntax', 'Theory', 90, 'Understand foundational statistics');

    // Agentic AI v1.0 modules & topics
    const mAg1 = Number(insertModule.run(agenticV1, 1, 'Agent Architecture & Tool Calling', 'Function schemas, structured outputs, and state machines.').lastInsertRowid);
    const mAg2 = Number(insertModule.run(agenticV1, 2, 'Memory, RAG & Retrieval Pipelines', 'Hybrid search, chunking strategies, and reranking.').lastInsertRowid);
    const mAg3 = Number(insertModule.run(agenticV1, 3, 'Multi-Agent Orchestration & Evals', 'Planner-executor graphs, guardrails, and benchmark evals.').lastInsertRowid);

    const tAg1 = Number(insertTopic.run(mAg1, 'AG-101', 1, 'Structured Outputs & JSON Schema Contracts', 'Designing deterministic tool schemas and validation.', 'Theory & Practical', 90, 'Build reliable structured LLM responses').lastInsertRowid);
    const tAg2 = Number(insertTopic.run(mAg1, 'AG-102', 2, 'ReAct Loops & Stateful Tool Execution', 'Tool routing, retries, and error recovery.', 'Practical', 120, 'Implement multi-step agent loops').lastInsertRowid);
    const tAg3 = Number(insertTopic.run(mAg2, 'AG-201', 1, 'Semantic Chunking & Vector Indexing', 'Embedding trade-offs and metadata filtering.', 'Theory & Practical', 120, 'Build production retrieval stores').lastInsertRowid);
    const tAg4 = Number(insertTopic.run(mAg2, 'AG-202', 2, 'Hybrid Search & Citation Grounding', 'BM25 + dense fusion and grounded synthesis.', 'Practical', 90, 'Prevent hallucinations with citations').lastInsertRowid);
    const tAg5 = Number(insertTopic.run(mAg3, 'AG-301', 1, 'Supervisor & Handoff Patterns', 'Multi-agent coordination and human-in-the-loop gates.', 'Theory & Practical', 120, 'Orchestrate specialized sub-agents').lastInsertRowid);

    // AI-DS 6mo v1.0
    const mA6_1 = Number(insertModule.run(aids6V1, 1, 'Analytics Core', 'Excel, SQL, and Python essentials').lastInsertRowid);
    const tA6_1 = Number(insertTopic.run(mA6_1, 'A6-101', 1, 'SQL Reporting & KPI Modeling', 'Analytical SQL and KPI definitions', 'Theory & Practical', 120, 'Build business dashboards').lastInsertRowid);
    const tA6_2 = Number(insertTopic.run(mA6_1, 'A6-102', 2, 'Applied Regression & Forecasting', 'Time-series decomposition and regression', 'Practical', 120, 'Forecast business trends').lastInsertRowid);

    // Linux Administration (7 modules from prompt)
    const mLnx1 = Number(insertModule.run(linuxV1, 1, 'Linux Fundamentals', 'Kernel, boot process, FHS, and distributions').lastInsertRowid);
    const mLnx2 = Number(insertModule.run(linuxV1, 2, 'Linux Commands', 'Navigation, pipes, grep, sed, awk, and text streams').lastInsertRowid);
    const mLnx3 = Number(insertModule.run(linuxV1, 3, 'User Management', 'Users, groups, sudoers, and PAM policies').lastInsertRowid);
    const mLnx4 = Number(insertModule.run(linuxV1, 4, 'File Permissions', 'chmod, chown, ACLs, and sticky bits').lastInsertRowid);
    const mLnx5 = Number(insertModule.run(linuxV1, 5, 'Networking', 'iproute2, DNS, SSH hardening, and firewalld').lastInsertRowid);
    const mLnx6 = Number(insertModule.run(linuxV1, 6, 'Shell Scripting', 'Bash automation, cron, and exit codes').lastInsertRowid);
    const mLnx7 = Number(insertModule.run(linuxV1, 7, 'Server Administration', 'systemd services, journalctl, Nginx, and backups').lastInsertRowid);

    const tLnx1 = Number(insertTopic.run(mLnx1, 'LNX-101', 1, 'Linux Architecture & Filesystem Hierarchy', 'Understanding /etc, /var, /proc, and boot stages.', 'Theory', 90, 'Navigate Linux system directories').lastInsertRowid);
    const tLnx2 = Number(insertTopic.run(mLnx2, 'LNX-201', 1, 'Streams, Pipes & Log Filtering with grep/awk', 'Combining CLI tools for real-time log triage.', 'Practical', 120, 'Analyze server logs rapidly').lastInsertRowid);
    const tLnx3 = Number(insertTopic.run(mLnx3, 'LNX-301', 1, 'Users, Groups & Least-Privilege Sudoers', 'Provisioning accounts and audit-safe sudo rules.', 'Theory & Practical', 90, 'Administer multi-user access safely').lastInsertRowid);
    const tLnx4 = Number(insertTopic.run(mLnx4, 'LNX-401', 1, 'POSIX Permissions, Umask & ACLs', 'Octal permissions, setuid, and getfacl/setfacl.', 'Practical', 90, 'Secure shared project directories').lastInsertRowid);
    const tLnx5 = Number(insertTopic.run(mLnx5, 'LNX-501', 1, 'SSH Key Auth & Firewalld Port Hardening', 'Locking down SSH and configuring zones.', 'Practical', 120, 'Harden Linux network interfaces').lastInsertRowid);
    const tLnx6 = Number(insertTopic.run(mLnx6, 'LNX-601', 1, 'Production Bash Backup Scripts & Cron', 'Idempotent bash scripts with logging.', 'Practical', 120, 'Automate recurring server tasks').lastInsertRowid);
    const tLnx7 = Number(insertTopic.run(mLnx7, 'LNX-701', 1, 'Systemd Unit Files & Service Recovery', 'Writing custom services and inspecting journalctl.', 'Theory & Practical', 120, 'Manage production daemons').lastInsertRowid);

    // Cloud v1.0
    const mCld1 = Number(insertModule.run(cloudV1, 1, 'Cloud IAM & VPC Networking', 'Subnets, route tables, and IAM roles').lastInsertRowid);
    insertTopic.run(mCld1, 'CLD-101', 1, 'VPC Subnets & Security Groups', 'Designing public and private cloud tiers', 'Theory & Practical', 120, 'Architect isolated cloud networks');

    // Batches (current date reference: 2026-12-17)
    const insertBatch = db.prepare(
      `INSERT INTO batches (
        batch_code, batch_name, course_id, course_version_id, description, batch_type, preferred_language, training_mode,
        enrollment_start_date, enrollment_closing_date, max_capacity, enrollment_status_override, enrollment_instructions,
        orientation_date, orientation_time, class_start_date, expected_completion_date, actual_completion_date,
        class_days, start_time, end_time, session_duration_minutes, time_zone,
        main_trainer_id, co_trainer_id, mentor_id, batch_status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Asia/Kolkata', ?, ?, ?, ?)`
    );

    const bTelugu9Id = Number(insertBatch.run(
      'CL-B09-TE', 'Telugu Batch 9', aids12Id, aids12V2,
      '12-month flagship AI & Data Science cohort delivered in Telugu with bilingual English technical terminology.',
      'Weekday', 'Telugu', 'Online',
      '2026-11-25', '2026-12-31', 25, null,
      'Tell learners: Please inform the learner that class timings and lab access credentials will be shared during orientation.',
      '2027-01-04', '18:30', '2027-01-06', '2027-12-30', null,
      'Mon, Wed, Fri', '19:30', '21:30', 120,
      karthikTrainerId, raviTrainerId, sanjayMentorId, 'Upcoming'
    ).lastInsertRowid);

    const bAgentic2Id = Number(insertBatch.run(
      'CL-AG-02', 'Agentic AI Batch 2', agenticId, agenticV1,
      'Weekend intensive on tool-calling agents, RAG grounding, and multi-agent evals.',
      'Weekend', 'English', 'Hybrid',
      '2026-11-15', '2026-12-18', 20, null,
      'Tell learners: Remind enrollees to install Python 3.12 and verify API sandbox access before Saturday orientation.',
      '2026-12-19', '10:00', '2026-12-26', '2027-04-25', null,
      'Sat, Sun', '10:00', '13:00', 180,
      karthikTrainerId, raviTrainerId, sanjayMentorId, 'Upcoming'
    ).lastInsertRowid);

    const bHindi4Id = Number(insertBatch.run(
      'CL-B04-HI', 'Hindi Foundation Batch 4', aids6Id, aids6V1,
      'Accelerated 6-month AI & Data Science track in Hindi.',
      'Weekday', 'Hindi', 'Online',
      '2026-12-01', '2027-01-10', 30, null,
      'Tell learners: Welcome kit dispatch begins 5 days prior to orientation.',
      '2027-01-12', '19:00', '2027-01-15', '2027-07-15', null,
      'Tue, Thu, Sat', '20:00', '22:00', 120,
      karthikTrainerId, null, divyaMentorId, 'Upcoming'
    ).lastInsertRowid);

    const bTamil3Id = Number(insertBatch.run(
      'CL-LNX-03', 'Tamil Weekend Batch 3', linuxId, linuxV1,
      'Hands-on Linux Administration weekend lab cohort in Tamil.',
      'Weekend', 'Tamil', 'Offline',
      '2026-12-05', '2027-01-05', 20, null,
      'Tell learners: Bring a laptop with at least 16GB RAM for local VM labs.',
      '2027-01-09', '10:30', '2027-01-16', '2027-04-18', null,
      'Sat, Sun', '10:00', '13:00', 180,
      priyaTrainerId, meeraTrainerId, divyaMentorId, 'Upcoming'
    ).lastInsertRowid);

    const bTelugu8Id = Number(insertBatch.run(
      'CL-B08-TE', 'Telugu Batch 8', aids12Id, aids12V2,
      'Active 12-month Telugu AI-DS cohort currently in Supervised ML.',
      'Weekday', 'Telugu', 'Online',
      '2026-08-15', '2026-09-25', 25, 'Closed',
      'Enrollment closed. Contact academic operations for lateral transfers.',
      '2026-09-28', '19:00', '2026-10-05', '2027-09-30', null,
      'Mon, Wed, Fri', '19:30', '21:30', 120,
      karthikTrainerId, raviTrainerId, sanjayMentorId, 'Active'
    ).lastInsertRowid);

    const bAgentic1Id = Number(insertBatch.run(
      'CL-AG-01', 'Agentic AI Batch 1', agenticId, agenticV1,
      'Active evening Agentic AI cohort building production RAG & tool systems.',
      'Evening', 'English', 'Online',
      '2026-09-20', '2026-10-28', 22, 'Closed',
      'Cohort in progress.',
      '2026-10-30', '19:00', '2026-11-02', '2027-03-05', null,
      'Tue, Thu', '19:00', '21:00', 120,
      karthikTrainerId, raviTrainerId, sanjayMentorId, 'Active'
    ).lastInsertRowid);

    const bLinux5Id = Number(insertBatch.run(
      'CL-LNX-05', 'Linux Operations Batch 5', linuxId, linuxV1,
      'Active evening hybrid Linux infrastructure cohort.',
      'Evening', 'English', 'Hybrid',
      '2026-10-01', '2026-11-05', 20, 'Closed',
      'Cohort in progress.',
      '2026-11-07', '18:30', '2026-11-10', '2027-02-15', null,
      'Tue, Thu', '18:30', '20:30', 120,
      priyaTrainerId, meeraTrainerId, divyaMentorId, 'Active'
    ).lastInsertRowid);

    const bCompletedId = Number(insertBatch.run(
      'CL-A6-02', 'AI-DS 6mo Batch 2', aids6Id, aids6V1,
      'Completed Hindi cohort with 91% placement readiness.',
      'Weekday', 'Hindi', 'Online',
      '2026-02-15', '2026-03-25', 24, 'Closed',
      'Cohort completed.',
      '2026-03-28', '19:00', '2026-04-01', '2026-10-15', '2026-10-15',
      'Mon, Wed, Fri', '19:00', '21:00', 120,
      karthikTrainerId, raviTrainerId, sanjayMentorId, 'Completed'
    ).lastInsertRowid);

    const bPausedId = Number(insertBatch.run(
      'CL-CLD-01', 'Cloud Evening Batch 1', cloudId, cloudV1,
      'Temporarily paused during AWS curriculum lab refresh.',
      'Evening', 'English', 'Online',
      '2026-09-01', '2026-10-01', 20, 'Closed',
      'Paused pending lab environment upgrade.',
      '2026-10-03', '19:00', '2026-10-06', '2027-02-10', null,
      'Tue, Thu', '19:00', '21:00', 120,
      priyaTrainerId, null, divyaMentorId, 'Paused'
    ).lastInsertRowid);

    const bCancelledId = Number(insertBatch.run(
      'CL-TMP-01', 'Tamil Pilot Batch 1', aids6Id, aids6V1,
      'Merged into Tamil Weekend cohort.',
      'Weekend', 'Tamil', 'Online',
      '2026-08-01', '2026-08-30', 20, 'Closed',
      'Batch cancelled prior to orientation.',
      '2026-09-05', '10:00', '2026-09-12', '2027-03-12', null,
      'Sat, Sun', '10:00', '12:30', 150,
      karthikTrainerId, null, null, 'Cancelled'
    ).lastInsertRowid);

    // Staff assignments history
    const insertStaffAssign = db.prepare(
      `INSERT INTO batch_staff_assignments (batch_id, staff_role, trainer_id, mentor_id, assigned_from, is_current, notes)
       VALUES (?, ?, ?, ?, ?, 1, ?)`
    );
    const allBatches = [
      [bTelugu9Id, karthikTrainerId, raviTrainerId, sanjayMentorId, '2026-11-25'],
      [bAgentic2Id, karthikTrainerId, raviTrainerId, sanjayMentorId, '2026-11-15'],
      [bHindi4Id, karthikTrainerId, null, divyaMentorId, '2026-12-01'],
      [bTamil3Id, priyaTrainerId, meeraTrainerId, divyaMentorId, '2026-12-05'],
      [bTelugu8Id, karthikTrainerId, raviTrainerId, sanjayMentorId, '2026-08-15'],
      [bAgentic1Id, karthikTrainerId, raviTrainerId, sanjayMentorId, '2026-09-20'],
      [bLinux5Id, priyaTrainerId, meeraTrainerId, divyaMentorId, '2026-10-01'],
      [bCompletedId, karthikTrainerId, raviTrainerId, sanjayMentorId, '2026-02-15'],
    ] as const;
    for (const [bId, mt, ct, mn, dt] of allBatches) {
      insertStaffAssign.run(bId, 'main_trainer', mt, null, dt, 'Initial main trainer allocation');
      if (ct) insertStaffAssign.run(bId, 'co_trainer', ct, null, dt, 'Co-trainer lab allocation');
      if (mn) insertStaffAssign.run(bId, 'mentor', null, mn, dt, 'Student success mentor allocation');
    }

    // Learners (20 realistic learners across batches)
    const insertLearner = db.prepare(
      `INSERT INTO learners (
        user_id, student_id, id_card_number, full_name, email, phone, alt_phone, dob, address,
        course_id, current_batch_id, enrollment_date, enrollment_status, preferred_language, training_mode,
        main_trainer_id, co_trainer_id, mentor_id, welcome_kit_status, welcome_kit_sent_date, welcome_kit_remarks,
        cancellation_date, cancellation_reason, internal_remarks, is_active
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const insertBatchStudent = db.prepare(
      `INSERT INTO batch_students (batch_id, learner_id, assigned_at, is_current, status_in_batch)
       VALUES (?, ?, ?, ?, ?)`
    );

    // Primary demo Student account (Arjun Reddy in Active Agentic AI Batch 1)
    const arjunUserId = Number(insertUser.run('arjun.reddy@student.codilearn.com', demoPassHash, 'Arjun Reddy', studentRoleId, '2026-12-17 07:45:00').lastInsertRowid);
    const arjunId = Number(insertLearner.run(
      arjunUserId, 'CL-2026-0101', 'IDC-2026-101', 'Arjun Reddy', 'arjun.reddy@student.codilearn.com', '+91 90001 10101', '+91 90001 10199', '1999-05-14', 'Madhapur, Hyderabad',
      agenticId, bAgentic1Id, '2026-10-20', 'Active', 'English', 'Online',
      karthikTrainerId, raviTrainerId, sanjayMentorId, 'Delivered', '2026-10-28', 'Couriered via BlueDart #BD8821',
      '', '', 'Strong participation in RAG architecture labs.', 1
    ).lastInsertRowid);
    insertBatchStudent.run(bAgentic1Id, arjunId, '2026-10-20', 1, 'Enrolled');

    const seedLearners: Array<{
      sid: string; idc: string; name: string; email: string; phone: string;
      courseId: number; batchId: number; enrollDate: string; status: string;
      lang: string; mode: string; mt: number; ct: number | null; mn: number | null;
      kit: string; kitDate?: string; kitRem?: string; cancelDate?: string; cancelReason?: string;
      remarks?: string; active?: number; batchStatus?: string;
    }> = [
      { sid: 'CL-2026-0102', idc: 'IDC-2026-102', name: 'Sneha Vemuri', email: 'sneha.vemuri@student.codilearn.com', phone: '+91 90001 10102', courseId: agenticId, batchId: bAgentic1Id, enrollDate: '2026-10-21', status: 'Active', lang: 'English', mode: 'Online', mt: karthikTrainerId, ct: raviTrainerId, mn: sanjayMentorId, kit: 'Delivered', kitDate: '2026-10-29', kitRem: 'Received in Bengaluru', remarks: 'Consistent quiz scores above 88%.' },
      { sid: 'CL-2026-0103', idc: 'IDC-2026-103', name: 'Vikramaditya Joshi', email: 'vikram.joshi@student.codilearn.com', phone: '+91 90001 10103', courseId: agenticId, batchId: bAgentic1Id, enrollDate: '2026-10-24', status: 'Active', lang: 'English', mode: 'Online', mt: karthikTrainerId, ct: raviTrainerId, mn: sanjayMentorId, kit: 'Sent', kitDate: '2026-11-01', kitRem: 'In transit', remarks: 'Missed two recent sessions due to shift rotation.' },
      { sid: 'CL-2026-0104', idc: 'IDC-2026-104', name: 'Harika Chowdary', email: 'harika.c@student.codilearn.com', phone: '+91 90001 10104', courseId: aids12Id, batchId: bTelugu8Id, enrollDate: '2026-09-12', status: 'Active', lang: 'Telugu', mode: 'Online', mt: karthikTrainerId, ct: raviTrainerId, mn: sanjayMentorId, kit: 'Delivered', kitDate: '2026-09-22', kitRem: 'Delivered Vijayawada', remarks: 'Top performer in SQL & ML cohorts.' },
      { sid: 'CL-2026-0105', idc: 'IDC-2026-105', name: 'Sai Kiran Goud', email: 'saikiran.g@student.codilearn.com', phone: '+91 90001 10105', courseId: aids12Id, batchId: bTelugu8Id, enrollDate: '2026-09-15', status: 'Active', lang: 'Telugu', mode: 'Online', mt: karthikTrainerId, ct: raviTrainerId, mn: sanjayMentorId, kit: 'Delivered', kitDate: '2026-09-24', kitRem: 'Delivered Hyderabad', remarks: 'Needs extra practice on Gradient Boosting.' },
      { sid: 'CL-2026-0106', idc: 'IDC-2026-106', name: 'Lakshmi Prasanna', email: 'lakshmi.p@student.codilearn.com', phone: '+91 90001 10106', courseId: aids12Id, batchId: bTelugu8Id, enrollDate: '2026-09-18', status: 'Active', lang: 'Telugu', mode: 'Online', mt: karthikTrainerId, ct: raviTrainerId, mn: sanjayMentorId, kit: 'Delivered', kitDate: '2026-09-25', kitRem: 'Delivered Guntur', remarks: 'Absent twice in December; mentor follow-up scheduled.' },
      { sid: 'CL-2026-0107', idc: 'IDC-2026-107', name: 'Rohan Malhotra', email: 'rohan.m@student.codilearn.com', phone: '+91 90001 10107', courseId: linuxId, batchId: bLinux5Id, enrollDate: '2026-11-01', status: 'Active', lang: 'English', mode: 'Hybrid', mt: priyaTrainerId, ct: meeraTrainerId, mn: divyaMentorId, kit: 'Delivered', kitDate: '2026-11-06', kitRem: 'Handed over at campus', remarks: 'Excellent shell scripting skills.' },
      { sid: 'CL-2026-0108', idc: 'IDC-2026-108', name: 'Neha Sharma', email: 'neha.sharma@student.codilearn.com', phone: '+91 90001 10108', courseId: linuxId, batchId: bLinux5Id, enrollDate: '2026-11-03', status: 'Active', lang: 'English', mode: 'Hybrid', mt: priyaTrainerId, ct: meeraTrainerId, mn: divyaMentorId, kit: 'Prepared', kitRem: 'Ready for pickup at Pune hub', remarks: 'Struggling with ACL permissions lab.' },
      { sid: 'CL-2026-0109', idc: 'IDC-2026-109', name: 'Tejaswi Nallamothu', email: 'tejaswi.n@student.codilearn.com', phone: '+91 90001 10109', courseId: aids12Id, batchId: bTelugu9Id, enrollDate: '2026-12-15', status: 'Active', lang: 'Telugu', mode: 'Online', mt: karthikTrainerId, ct: raviTrainerId, mn: sanjayMentorId, kit: 'Pending', kitRem: 'Awaiting address confirmation', remarks: 'Enrolled this week for Telugu Batch 9.' },
      { sid: 'CL-2026-0110', idc: 'IDC-2026-110', name: 'Pranav Katragadda', email: 'pranav.k@student.codilearn.com', phone: '+91 90001 10110', courseId: aids12Id, batchId: bTelugu9Id, enrollDate: '2026-12-16', status: 'Active', lang: 'Telugu', mode: 'Online', mt: karthikTrainerId, ct: raviTrainerId, mn: sanjayMentorId, kit: 'Pending', kitRem: 'New registration this week', remarks: 'Prefers evening practice sessions.' },
      { sid: 'CL-2026-0111', idc: 'IDC-2026-111', name: 'Aishwarya Iyer', email: 'aishwarya.i@student.codilearn.com', phone: '+91 90001 10111', courseId: agenticId, batchId: bAgentic2Id, enrollDate: '2026-12-14', status: 'Active', lang: 'English', mode: 'Hybrid', mt: karthikTrainerId, ct: raviTrainerId, mn: sanjayMentorId, kit: 'Prepared', kitRem: 'Packed for orientation handover', remarks: 'Attending Saturday orientation.' },
      { sid: 'CL-2026-0112', idc: 'IDC-2026-112', name: 'Mohammed Farhan', email: 'm.farhan@student.codilearn.com', phone: '+91 90001 10112', courseId: agenticId, batchId: bAgentic2Id, enrollDate: '2026-12-17', status: 'Pending Onboarding', lang: 'English', mode: 'Hybrid', mt: karthikTrainerId, ct: raviTrainerId, mn: sanjayMentorId, kit: 'Pending', kitRem: 'Registered today', remarks: 'Onboarding checklist pending.' },
      { sid: 'CL-2026-0113', idc: 'IDC-2026-113', name: 'Deepak Verma', email: 'deepak.v@student.codilearn.com', phone: '+91 90001 10113', courseId: aids6Id, batchId: bHindi4Id, enrollDate: '2026-12-15', status: 'Active', lang: 'Hindi', mode: 'Online', mt: karthikTrainerId, ct: null, mn: divyaMentorId, kit: 'Pending', kitRem: 'Queued for Jan dispatch', remarks: 'Switched from evening interest to Hindi Batch 4.' },
      { sid: 'CL-2026-0114', idc: 'IDC-2026-114', name: 'Kavitha Murugan', email: 'kavitha.m@student.codilearn.com', phone: '+91 90001 10114', courseId: linuxId, batchId: bTamil3Id, enrollDate: '2026-12-16', status: 'Active', lang: 'Tamil', mode: 'Offline', mt: priyaTrainerId, ct: meeraTrainerId, mn: divyaMentorId, kit: 'Prepared', kitRem: 'Ready at Chennai center', remarks: 'Registered for Tamil weekend cohort.' },
      { sid: 'CL-2026-0115', idc: 'IDC-2026-115', name: 'Suresh Babu', email: 'suresh.b@student.codilearn.com', phone: '+91 90001 10115', courseId: aids12Id, batchId: bTelugu9Id, enrollDate: '2026-12-08', status: 'Active', lang: 'Telugu', mode: 'Online', mt: karthikTrainerId, ct: raviTrainerId, mn: sanjayMentorId, kit: 'Sent', kitDate: '2026-12-14', kitRem: 'DTDC tracking #DT5512', remarks: 'Ready for Jan 4 orientation.' },
      { sid: 'CL-2026-0116', idc: 'IDC-2026-116', name: 'Pooja Deshpande', email: 'pooja.d@student.codilearn.com', phone: '+91 90001 10116', courseId: aids6Id, batchId: bCompletedId, enrollDate: '2026-03-20', status: 'Completed', lang: 'Hindi', mode: 'Online', mt: karthikTrainerId, ct: raviTrainerId, mn: sanjayMentorId, kit: 'Delivered', kitDate: '2026-03-30', kitRem: 'Completed course', remarks: 'Placed as Junior Data Analyst.' },
      { sid: 'CL-2026-0117', idc: 'IDC-2026-117', name: 'Nikhil Bansal', email: 'nikhil.b@student.codilearn.com', phone: '+91 90001 10117', courseId: aids6Id, batchId: bCompletedId, enrollDate: '2026-03-22', status: 'Completed', lang: 'Hindi', mode: 'Online', mt: karthikTrainerId, ct: raviTrainerId, mn: sanjayMentorId, kit: 'Delivered', kitDate: '2026-03-31', kitRem: 'Completed course', remarks: 'Completed capstone project with distinction.' },
      { sid: 'CL-2026-0118', idc: 'IDC-2026-118', name: 'Raghuveer Singh', email: 'raghuveer.s@student.codilearn.com', phone: '+91 90001 10118', courseId: aids12Id, batchId: bTelugu8Id, enrollDate: '2026-09-20', status: 'Cancelled', lang: 'Telugu', mode: 'Online', mt: karthikTrainerId, ct: raviTrainerId, mn: sanjayMentorId, kit: 'Not Required', cancelDate: '2026-11-12', cancelReason: 'Relocated abroad for onsite assignment; refund processed.', remarks: 'Historical attendance retained.', active: 0, batchStatus: 'Cancelled' },
      { sid: 'CL-2026-0119', idc: 'IDC-2026-119', name: 'Swathi Menon', email: 'swathi.m@student.codilearn.com', phone: '+91 90001 10119', courseId: linuxId, batchId: bLinux5Id, enrollDate: '2026-11-04', status: 'Cancelled', lang: 'English', mode: 'Hybrid', mt: priyaTrainerId, ct: meeraTrainerId, mn: divyaMentorId, kit: 'Not Required', cancelDate: '2026-11-28', cancelReason: 'Schedule conflict with university exams; requested deferral to Q1.', remarks: 'Eligible for Q1 re-enrollment.', active: 0, batchStatus: 'Cancelled' },
    ];

    const learnerIds: Record<string, number> = { 'CL-2026-0101': arjunId };
    for (const l of seedLearners) {
      const uid = Number(insertUser.run(l.email, demoPassHash, l.name, studentRoleId, null).lastInsertRowid);
      const lid = Number(insertLearner.run(
        uid, l.sid, l.idc, l.name, l.email, l.phone, '', '1998-08-10', 'Hyderabad, India',
        l.courseId, l.batchId, l.enrollDate, l.status, l.lang, l.mode,
        l.mt, l.ct, l.mn, l.kit, l.kitDate || '', l.kitRem || '',
        l.cancelDate || '', l.cancelReason || '', l.remarks || '', l.active ?? 1
      ).lastInsertRowid);
      learnerIds[l.sid] = lid;
      insertBatchStudent.run(l.batchId, lid, l.enrollDate, l.status === 'Cancelled' ? 0 : 1, l.batchStatus || (l.status === 'Completed' ? 'Completed' : 'Enrolled'));
    }

    // Class Sessions (historical + today 2026-12-17 + upcoming)
    const insertSession = db.prepare(
      `INSERT INTO class_sessions (
        session_code, batch_id, course_id, session_date, start_time, end_time,
        main_trainer_id, co_trainer_id, mentor_id, session_title, session_status,
        session_notes, homework, next_session_plan, attendance_submitted, attendance_submitted_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const insertSessionStaff = db.prepare(
      'INSERT INTO session_staff (session_id, staff_role, trainer_id, mentor_id, attended, contribution_notes) VALUES (?, ?, ?, ?, 1, ?)'
    );
    const insertSessionTopic = db.prepare(
      `INSERT INTO session_topics (session_id, topic_id, coverage_status, taught_by_role, taught_by_trainer_id, theory_completed, practical_completed, remarks)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const insertAttendance = db.prepare(
      `INSERT INTO attendance (session_id, learner_id, status, check_in_time, check_out_time, remarks, marked_by_user_id, updated_by_user_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const insertProgress = db.prepare(
      `INSERT INTO student_topic_progress (learner_id, batch_id, topic_id, status, practical_status, trainer_remarks, last_session_id, updated_by_user_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const insertMissed = db.prepare(
      `INSERT INTO student_missed_topics (learner_id, batch_id, session_id, topic_id, missed_reason, revision_status, follow_up_date, remarks)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );

    // Agentic AI Batch 1 Sessions
    const sAg1 = Number(insertSession.run('SES-AG1-01', bAgentic1Id, agenticId, '2026-12-03', '19:00', '21:00', karthikTrainerId, raviTrainerId, sanjayMentorId, 'Structured Outputs & Tool Contracts', 'Completed', 'Covered strict JSON schema contracts and validation errors.', 'Build a weather + calendar tool schema.', 'ReAct loop implementation.', 1, '2026-12-03 21:05:00').lastInsertRowid);
    const sAg2 = Number(insertSession.run('SES-AG1-02', bAgentic1Id, agenticId, '2026-12-08', '19:00', '21:00', karthikTrainerId, raviTrainerId, sanjayMentorId, 'ReAct Loops & Stateful Tool Execution', 'Completed', 'Live coding ReAct loop with retry backoff.', 'Add max-step guardrails to lab repo.', 'Vector chunking & embeddings.', 1, '2026-12-08 21:10:00').lastInsertRowid);
    const sAg3 = Number(insertSession.run('SES-AG1-03', bAgentic1Id, agenticId, '2026-12-12', '19:00', '21:00', karthikTrainerId, raviTrainerId, sanjayMentorId, 'Semantic Chunking & Hybrid Retrieval', 'Completed', 'Compared dense vs BM25 retrieval quality.', 'Index 50 docs in local vector store.', 'Supervisor handoff patterns.', 1, '2026-12-12 21:05:00').lastInsertRowid);
    const sAg4Today = Number(insertSession.run('SES-AG1-04', bAgentic1Id, agenticId, '2026-12-17', '19:00', '21:00', karthikTrainerId, raviTrainerId, sanjayMentorId, 'Hybrid Search & Citation Grounding Lab', 'Scheduled', '', 'Prepare RAG evaluation dataset.', 'Multi-agent supervisor patterns.', 0, null).lastInsertRowid);
    const sAg5Next = Number(insertSession.run('SES-AG1-05', bAgentic1Id, agenticId, '2026-12-22', '19:00', '21:00', karthikTrainerId, raviTrainerId, sanjayMentorId, 'Supervisor & Multi-Agent Handoffs', 'Scheduled', '', '', '', 0, null).lastInsertRowid);

    for (const sid of [sAg1, sAg2, sAg3]) {
      insertSessionStaff.run(sid, 'main_trainer', karthikTrainerId, null, 'Delivered architecture & core theory');
      insertSessionStaff.run(sid, 'co_trainer', raviTrainerId, null, 'Led live coding & debugging breakout');
    }
    insertSessionTopic.run(sAg1, tAg1, 'Completed', 'main_trainer', karthikTrainerId, 1, 1, 'All schema patterns demonstrated');
    insertSessionTopic.run(sAg2, tAg2, 'Completed', 'co_trainer', raviTrainerId, 1, 1, 'Ravi led practical ReAct loop lab');
    insertSessionTopic.run(sAg3, tAg3, 'Completed', 'main_trainer', karthikTrainerId, 1, 1, 'Completed chunking & indexing');

    // Attendance for Agentic AI Batch 1 (Arjun, Sneha, Vikram)
    const arjun = learnerIds['CL-2026-0101'];
    const sneha = learnerIds['CL-2026-0102'];
    const vikram = learnerIds['CL-2026-0103'];

    // Session 1: all present
    insertAttendance.run(sAg1, arjun, 'Present', '18:58', '21:02', 'Active in Q&A', karthikUserId, karthikUserId);
    insertAttendance.run(sAg1, sneha, 'Present', '18:55', '21:00', '', karthikUserId, karthikUserId);
    insertAttendance.run(sAg1, vikram, 'Present', '19:04', '21:00', '', karthikUserId, karthikUserId);

    // Session 2: Arjun & Sneha present, Vikram absent -> Vikram missed tAg2!
    insertAttendance.run(sAg2, arjun, 'Present', '19:00', '21:05', 'Completed lab exercise cleanly', karthikUserId, karthikUserId);
    insertAttendance.run(sAg2, sneha, 'Present', '18:59', '21:00', '', karthikUserId, karthikUserId);
    insertAttendance.run(sAg2, vikram, 'Absent', '', '', 'Informed shift conflict', karthikUserId, karthikUserId);

    // Session 3: Arjun Late (missed part), Sneha Present, Vikram Absent -> missed tAg3!
    insertAttendance.run(sAg3, arjun, 'Late', '19:35', '21:02', 'Joined 35 mins late; caught up on lab', karthikUserId, karthikUserId);
    insertAttendance.run(sAg3, sneha, 'Present', '18:57', '21:00', '', karthikUserId, karthikUserId);
    insertAttendance.run(sAg3, vikram, 'Absent', '', '', 'No prior notice', karthikUserId, karthikUserId);

    // Individual Topic Progress (decoupled from attendance!)
    insertProgress.run(arjun, bAgentic1Id, tAg1, 'Completed', 'Completed', 'Solid schema design', sAg1, karthikUserId);
    insertProgress.run(arjun, bAgentic1Id, tAg2, 'Completed', 'Completed', 'Passed practical retry test', sAg2, raviUserId);
    insertProgress.run(arjun, bAgentic1Id, tAg3, 'Revision Required', 'In Progress', 'Arrived late; needs vector index revision', sAg3, karthikUserId);
    insertProgress.run(arjun, bAgentic1Id, tAg4, 'Not Started', 'Pending', '', null, null);
    insertProgress.run(arjun, bAgentic1Id, tAg5, 'Not Started', 'Pending', '', null, null);

    insertProgress.run(sneha, bAgentic1Id, tAg1, 'Completed', 'Completed', 'Excellent work', sAg1, karthikUserId);
    insertProgress.run(sneha, bAgentic1Id, tAg2, 'Completed', 'Completed', '', sAg2, raviUserId);
    insertProgress.run(sneha, bAgentic1Id, tAg3, 'Completed', 'Completed', '', sAg3, karthikUserId);

    insertProgress.run(vikram, bAgentic1Id, tAg1, 'Completed', 'Completed', '', sAg1, karthikUserId);
    insertProgress.run(vikram, bAgentic1Id, tAg2, 'Missed Session', 'Pending', 'Missed ReAct lab', sAg2, karthikUserId);
    insertProgress.run(vikram, bAgentic1Id, tAg3, 'Missed Session', 'Pending', 'Missed chunking session', sAg3, karthikUserId);

    insertMissed.run(vikram, bAgentic1Id, sAg2, tAg2, 'Absent', 'Revision Scheduled', '2026-12-20', 'Scheduled 1-on-1 catch-up with Ravi Teja');
    insertMissed.run(vikram, bAgentic1Id, sAg3, tAg3, 'Absent', 'Pending', '2026-12-21', 'Needs vector indexing walkthrough');
    insertMissed.run(arjun, bAgentic1Id, sAg3, tAg3, 'Late Arrival', 'Pending', '2026-12-19', 'Missed first 35 mins covering chunking math');

    // Telugu Batch 8 Sessions
    const sTe1 = Number(insertSession.run('SES-TE8-01', bTelugu8Id, aids12Id, '2026-11-28', '19:30', '21:30', karthikTrainerId, raviTrainerId, sanjayMentorId, 'SQL Joins & Cohort Retention', 'Completed', 'Covered window functions and multi-table joins.', 'Solve 5 retention queries.', 'Linear & Logistic Regression.', 1, '2026-11-28 21:35:00').lastInsertRowid);
    const sTe2 = Number(insertSession.run('SES-TE8-02', bTelugu8Id, aids12Id, '2026-12-05', '19:30', '21:30', karthikTrainerId, raviTrainerId, sanjayMentorId, 'Regression Diagnostics & ROC', 'Completed', 'Evaluated precision-recall curves.', 'Submit house-price notebook.', 'Gradient Boosting lab.', 1, '2026-12-05 21:32:00').lastInsertRowid);
    const sTe3 = Number(insertSession.run('SES-TE8-03', bTelugu8Id, aids12Id, '2026-12-14', '19:30', '21:30', karthikTrainerId, raviTrainerId, sanjayMentorId, 'XGBoost & SHAP Explainability', 'Completed', 'Ravi walked through hyperparameter tuning lab.', 'Tune XGBoost depth & learning rate.', 'PyTorch Tensors.', 1, '2026-12-14 21:40:00').lastInsertRowid);
    insertSession.run('SES-TE8-04', bTelugu8Id, aids12Id, '2026-12-18', '19:30', '21:30', karthikTrainerId, raviTrainerId, sanjayMentorId, 'PyTorch Tensors & Autograd Loop', 'Scheduled', '', '', '', 0, null);

    insertSessionTopic.run(sTe1, tAids4, 'Completed', 'main_trainer', karthikTrainerId, 1, 1, '');
    insertSessionTopic.run(sTe1, tAids5, 'Completed', 'co_trainer', raviTrainerId, 1, 1, 'Co-trainer SQL cohort workshop');
    insertSessionTopic.run(sTe2, tAids6, 'Completed', 'main_trainer', karthikTrainerId, 1, 1, '');
    insertSessionTopic.run(sTe3, tAids7, 'Partially Completed', 'co_trainer', raviTrainerId, 1, 0, 'SHAP practical continuing next week');

    const harika = learnerIds['CL-2026-0104'];
    const saikiran = learnerIds['CL-2026-0105'];
    const lakshmi = learnerIds['CL-2026-0106'];

    for (const sid of [sTe1, sTe2, sTe3]) {
      insertAttendance.run(sid, harika, 'Present', '19:28', '21:30', '', karthikUserId, karthikUserId);
    }
    insertAttendance.run(sTe1, saikiran, 'Present', '19:31', '21:30', '', karthikUserId, karthikUserId);
    insertAttendance.run(sTe2, saikiran, 'Present', '19:30', '21:30', '', karthikUserId, karthikUserId);
    insertAttendance.run(sTe3, saikiran, 'Late', '19:55', '21:30', '', karthikUserId, karthikUserId);

    insertAttendance.run(sTe1, lakshmi, 'Present', '19:30', '21:30', '', karthikUserId, karthikUserId);
    insertAttendance.run(sTe2, lakshmi, 'Absent', '', '', 'Family emergency', karthikUserId, karthikUserId);
    insertAttendance.run(sTe3, lakshmi, 'Absent', '', '', 'Unreachable', karthikUserId, karthikUserId);

    insertProgress.run(harika, bTelugu8Id, tAids4, 'Completed', 'Completed', '', sTe1, karthikUserId);
    insertProgress.run(harika, bTelugu8Id, tAids5, 'Completed', 'Completed', '', sTe1, raviUserId);
    insertProgress.run(harika, bTelugu8Id, tAids6, 'Completed', 'Completed', '', sTe2, karthikUserId);
    insertProgress.run(harika, bTelugu8Id, tAids7, 'In Progress', 'Pending', '', sTe3, raviUserId);

    insertProgress.run(lakshmi, bTelugu8Id, tAids4, 'Completed', 'Completed', '', sTe1, karthikUserId);
    insertProgress.run(lakshmi, bTelugu8Id, tAids6, 'Missed Session', 'Pending', '', sTe2, karthikUserId);
    insertProgress.run(lakshmi, bTelugu8Id, tAids7, 'Missed Session', 'Pending', '', sTe3, raviUserId);
    insertMissed.run(lakshmi, bTelugu8Id, sTe2, tAids6, 'Absent', 'Pending', '2026-12-19', 'Needs regression review');
    insertMissed.run(lakshmi, bTelugu8Id, sTe3, tAids7, 'Absent', 'Pending', '2026-12-20', 'Needs XGBoost lab catch-up');

    // Linux Batch 5 Sessions (including Today 2026-12-17)
    const sLnx1 = Number(insertSession.run('SES-LNX5-01', bLinux5Id, linuxId, '2026-12-10', '18:30', '20:30', priyaTrainerId, meeraTrainerId, divyaMentorId, 'POSIX Permissions & ACLs', 'Completed', 'Lab on chmod/chown and ACL troubleshooting.', 'Complete permissions worksheet.', 'SSH hardening.', 1, '2026-12-10 20:35:00').lastInsertRowid);
    insertSession.run('SES-LNX5-02', bLinux5Id, linuxId, '2026-12-17', '18:30', '20:30', priyaTrainerId, meeraTrainerId, divyaMentorId, 'SSH Key Auth & Firewalld Hardening', 'Scheduled', '', 'Review firewall zones.', 'Bash automation.', 0, null);
    insertSessionTopic.run(sLnx1, tLnx4, 'Completed', 'co_trainer', meeraTrainerId, 1, 1, 'Meera conducted full ACL lab');

    const rohan = learnerIds['CL-2026-0107'];
    const neha = learnerIds['CL-2026-0108'];
    insertAttendance.run(sLnx1, rohan, 'Present', '18:28', '20:30', '', priyaUserId, priyaUserId);
    insertAttendance.run(sLnx1, neha, 'Present', '18:32', '20:30', 'Needs follow-up on ACL flags', priyaUserId, priyaUserId);
    insertProgress.run(rohan, bLinux5Id, tLnx4, 'Completed', 'Completed', '', sLnx1, meeraUserId);
    insertProgress.run(neha, bLinux5Id, tLnx4, 'Practical Pending', 'In Progress', 'Re-run ACL lab exercise', sLnx1, meeraUserId);

    // Assignments & Submissions
    const insertAssignment = db.prepare(
      'INSERT INTO assignments (batch_id, course_id, learner_id, title, description, due_date, max_marks, created_by_user_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    );
    const asg1 = Number(insertAssignment.run(bAgentic1Id, agenticId, null, 'Build a Multi-Tool Support Agent', 'Implement JSON schema tool calls with fallback handling for 3 tools.', '2026-12-21', 100, karthikUserId).lastInsertRowid);
    const asg2 = Number(insertAssignment.run(bTelugu8Id, aids12Id, null, 'Customer Churn Feature Pipeline', 'Create an end-to-end Pandas + XGBoost churn classifier with SHAP plots.', '2026-12-23', 100, karthikUserId).lastInsertRowid);
    const asg3 = Number(insertAssignment.run(bLinux5Id, linuxId, null, 'Hardened Nginx & Firewalld Playbook', 'Document SSH lockdown and systemd unit configuration.', '2026-12-24', 50, priyaUserId).lastInsertRowid);

    const insertSubmission = db.prepare(
      `INSERT INTO assignment_submissions (assignment_id, learner_id, submission_text, submitted_at, marks_obtained, feedback, review_status, reviewed_by_user_id, reviewed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    insertSubmission.run(asg1, arjun, 'Implemented weather, ticket lookup, and calendar tools with Zod validation.', '2026-12-16 14:20:00', 92, 'Clean schema validation and retry logic.', 'Accepted', karthikUserId, '2026-12-16 19:10:00');
    insertSubmission.run(asg1, sneha, 'Submitted GitHub repo with 3 tools and unit tests.', '2026-12-16 16:00:00', null, '', 'Submitted', null, null);
    insertSubmission.run(asg2, harika, 'Uploaded notebook with 0.89 ROC-AUC and SHAP summary.', '2026-12-15 11:30:00', 95, 'Exceptional feature engineering.', 'Accepted', karthikUserId, '2026-12-16 10:00:00');

    // Assessments & Results
    const insertAssessment = db.prepare(
      'INSERT INTO assessments (batch_id, course_id, title, assessment_type, assessment_date, max_marks, description, created_by_user_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    );
    const asm1 = Number(insertAssessment.run(bAgentic1Id, agenticId, 'Module 1 Practical: Tool Calling', 'Practical', '2026-12-10', 100, 'Live 60-minute structured output & tool execution challenge.', karthikUserId).lastInsertRowid);
    const asm2 = Number(insertAssessment.run(bTelugu8Id, aids12Id, 'SQL & Statistics Mid-Term', 'Theory', '2026-12-02', 100, 'Cohort retention SQL + statistical inference evaluation.', karthikUserId).lastInsertRowid);

    const insertResult = db.prepare(
      'INSERT INTO assessment_results (assessment_id, learner_id, marks_obtained, grade_label, remarks, evaluated_by_user_id) VALUES (?, ?, ?, ?, ?, ?)'
    );
    insertResult.run(asm1, arjun, 89, 'A', 'Strong schema design', karthikUserId);
    insertResult.run(asm1, sneha, 94, 'A+', 'Flawless tool routing', karthikUserId);
    insertResult.run(asm1, vikram, 62, 'C', 'Needs practice on error retries', karthikUserId);
    insertResult.run(asm2, harika, 96, 'A+', 'Top score in cohort', karthikUserId);
    insertResult.run(asm2, saikiran, 78, 'B+', 'Good query structure', karthikUserId);
    insertResult.run(asm2, lakshmi, 54, 'C', 'Follow-up revision recommended', karthikUserId);

    // Mentor Follow-ups
    const insertFollowup = db.prepare(
      'INSERT INTO mentor_followups (learner_id, mentor_id, followup_date, activity_type, notes, action_items, attention_resolved) VALUES (?, ?, ?, ?, ?, ?, ?)'
    );
    insertFollowup.run(vikram, sanjayMentorId, '2026-12-15', 'Call', 'Spoke with Vikram regarding shift overlaps causing missed sessions.', 'Scheduled Saturday catch-up with Ravi Teja for ReAct lab.', 0);
    insertFollowup.run(lakshmi, sanjayMentorId, '2026-12-16', 'Attendance Warning', 'Reached out via phone; family emergency resolved, resuming Friday.', 'Share recorded SQL/ML sessions and schedule regression recap.', 0);
    insertFollowup.run(arjun, sanjayMentorId, '2026-12-14', '1-on-1', 'Reviewed portfolio project milestone and mock interview readiness.', 'Complete RAG evaluation script by Dec 20.', 1);

    // Study Materials
    const insertMaterial = db.prepare(
      'INSERT INTO study_materials (course_id, batch_id, topic_id, title, description, material_type, file_path_or_url, uploaded_by_user_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    );
    insertMaterial.run(agenticId, bAgentic1Id, tAg1, 'JSON Schema Tool Calling Reference Guide', 'Annotated examples for strict structured outputs and tool errors.', 'PDF', '/materials/agentic-tool-calling-guide.pdf', karthikUserId);
    insertMaterial.run(agenticId, bAgentic1Id, tAg3, 'Hybrid RAG Architecture Notebook', 'Starter Jupyter notebook comparing BM25 + dense vectors.', 'Code Lab', '/materials/hybrid-rag-starter.ipynb', raviUserId);
    insertMaterial.run(aids12Id, bTelugu8Id, tAids7, 'XGBoost & SHAP Cheat Sheet', 'Key hyperparameters and interpretability workflows.', 'Slides', '/materials/xgboost-shap-slides.pdf', karthikUserId);
    insertMaterial.run(linuxId, bLinux5Id, tLnx4, 'Linux POSIX & ACL Lab Sheet', 'Step-by-step commands for getfacl/setfacl.', 'Notes', '/materials/linux-acl-lab.md', priyaUserId);

    // Learner Remarks
    const insertRemark = db.prepare(
      'INSERT INTO learner_remarks (learner_id, author_user_id, author_role, remark_text) VALUES (?, ?, ?, ?)'
    );
    insertRemark.run(arjun, karthikUserId, 'Main Trainer', 'Consistently helps peers debug tool schemas in breakout rooms.');
    insertRemark.run(vikram, sanjayMentorId, 'Mentor', 'Needs evening session recordings sent within 2 hours of class.');

    // Notifications
    const insertNotif = db.prepare(
      'INSERT INTO notifications (user_id, target_role, category, title, message, link_view, is_read) VALUES (?, ?, ?, ?, ?, ?, ?)'
    );
    insertNotif.run(null, 'admin', 'Enrollment', 'Batch Enrollment Closing Tomorrow', 'Agentic AI Batch 2 enrollment closes on Dec 18 (14 / 20 seats filled).', 'batches', 0);
    insertNotif.run(null, 'admin', 'Orientation', 'Upcoming Orientation: Dec 19', 'Agentic AI Batch 2 orientation starts Saturday at 10:00 AM IST.', 'batches', 0);
    insertNotif.run(null, 'admin', 'Welcome Kit', '3 Learners Awaiting Welcome Kit', 'New registrations in Telugu Batch 9 and Hindi Batch 4 have pending welcome kits.', 'learners', 0);
    insertNotif.run(null, 'main_trainer', 'Session', 'Two Sessions Scheduled Today', 'Agentic AI Batch 1 (19:00) and Linux Operations Batch 5 (18:30).', 'sessions', 0);
    insertNotif.run(sanjayUserId, 'mentor', 'Attention', '2 Assigned Learners Need Attention', 'Vikramaditya Joshi and Lakshmi Prasanna have pending missed topics.', 'missed-topics', 0);

    // Audit Logs
    db.prepare(
      'INSERT INTO audit_logs (user_id, action, entity_type, entity_id, old_value_json, new_value_json, ip_address) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(karthikUserId, 'SUBMIT_ATTENDANCE', 'class_sessions', sAg3, null, JSON.stringify({ present: 1, late: 1, absent: 1 }), '127.0.0.1');

    // Application Settings
    const defaultSettings: Record<string, unknown> = {
      instituteName: 'codiLearn Academy',
      applicationName: 'codiLearn Training Management System',
      appUrl: 'https://trainer.codilearn.com',
      timeZone: 'Asia/Kolkata',
      defaultLanguage: 'English',
      attendanceThreshold: 75,
      lowProgressThreshold: 50,
      maxMissedTopicsBeforeAlert: 2,
      welcomeKitTrackingEnabled: true,
      csvImportAllowPartial: false,
      customLanguages: ['Telugu', 'Hindi', 'Tamil', 'English'],
      customBatchTypes: ['Weekday', 'Weekend', 'Evening', 'Custom'],
      customLearnerStatuses: ['Active', 'Pending Onboarding', 'Completed', 'Paused', 'Cancelled'],
      batchOverviewVisibleGroups: ['Enrolling Now', 'Upcoming Schedule', 'Active Batches', 'Completed Batches', 'Paused / On Hold', 'Cancelled Batches'],
      notificationPreferences: {
        newLearner: true,
        batchClosingSoon: true,
        lowAttendance: true,
        missedTopics: true,
        pendingAssignments: true,
      },
    };
    const insertSetting = db.prepare('INSERT INTO application_settings (setting_key, setting_value_json) VALUES (?, ?)');
    for (const [k, v] of Object.entries(defaultSettings)) {
      insertSetting.run(k, JSON.stringify(v));
    }
  });

  tx();
  ensureRbacAndSidebarSeeded();
}

export const DEFAULT_MODULES = [
  'dashboard',
  'trainers',
  'batches',
  'learners',
  'courses',
  'syllabus',
  'sessions',
  'attendance',
  'progress',
  'reports',
  'settings',
] as const;

export const DEFAULT_SIDEBAR_ITEMS = [
  { item_key: 'dashboard', label: 'Dashboard', group_name: 'MAIN', view_key: 'dashboard', module_key: 'dashboard', icon_name: 'LayoutDashboard', sort_order: 1, is_enabled: 1, roles: ['admin', 'main_trainer', 'co_trainer', 'mentor', 'student'] },
  { item_key: 'trainers', label: 'Trainers', group_name: 'MAIN', view_key: 'trainers', module_key: 'trainers', icon_name: 'UserCheck', sort_order: 2, is_enabled: 1, roles: ['admin', 'main_trainer', 'co_trainer', 'mentor'] },
  { item_key: 'batches', label: 'Batches', group_name: 'MAIN', view_key: 'batches', module_key: 'batches', icon_name: 'Layers', sort_order: 3, is_enabled: 1, roles: ['admin', 'main_trainer', 'co_trainer', 'mentor', 'student'] },
  { item_key: 'learners', label: 'Learners', group_name: 'MAIN', view_key: 'learners', module_key: 'learners', icon_name: 'GraduationCap', sort_order: 4, is_enabled: 1, roles: ['admin', 'main_trainer', 'co_trainer', 'mentor', 'student'] },
  { item_key: 'courses', label: 'Courses', group_name: 'MAIN', view_key: 'courses', module_key: 'courses', icon_name: 'BookOpen', sort_order: 5, is_enabled: 1, roles: ['admin', 'main_trainer', 'co_trainer', 'mentor', 'student'] },
  { item_key: 'syllabus', label: 'Syllabus', group_name: 'MAIN', view_key: 'syllabus', module_key: 'syllabus', icon_name: 'ListChecks', sort_order: 6, is_enabled: 1, roles: ['admin', 'main_trainer', 'co_trainer', 'mentor', 'student'] },
  { item_key: 'sessions', label: 'Sessions', group_name: 'MAIN', view_key: 'sessions', module_key: 'sessions', icon_name: 'CalendarDays', sort_order: 7, is_enabled: 1, roles: ['admin', 'main_trainer', 'co_trainer', 'mentor', 'student'] },
  { item_key: 'attendance', label: 'Attendance', group_name: 'MAIN', view_key: 'attendance', module_key: 'attendance', icon_name: 'CheckSquare', sort_order: 8, is_enabled: 1, roles: ['admin', 'main_trainer', 'co_trainer', 'mentor', 'student'] },
  { item_key: 'reports', label: 'Reports', group_name: 'MAIN', view_key: 'reports', module_key: 'reports', icon_name: 'BarChart3', sort_order: 9, is_enabled: 1, roles: ['admin', 'main_trainer', 'co_trainer', 'mentor'] },
  { item_key: 'settings-users', label: 'User Management', group_name: 'SETTINGS', view_key: 'settings-users', module_key: 'settings', icon_name: 'Users', sort_order: 10, is_enabled: 1, roles: ['admin'] },
  { item_key: 'settings-access', label: 'Access Control', group_name: 'SETTINGS', view_key: 'settings-access', module_key: 'settings', icon_name: 'ShieldCheck', sort_order: 11, is_enabled: 1, roles: ['admin'] },
  { item_key: 'settings-sidebar', label: 'Sidebar Configuration', group_name: 'SETTINGS', view_key: 'settings-sidebar', module_key: 'settings', icon_name: 'PanelLeft', sort_order: 12, is_enabled: 1, roles: ['admin'] },
  { item_key: 'settings-app', label: 'Application Settings', group_name: 'SETTINGS', view_key: 'settings-app', module_key: 'settings', icon_name: 'Settings', sort_order: 13, is_enabled: 1, roles: ['admin'] },
  { item_key: 'settings-system', label: 'Installer & Migrations', group_name: 'SETTINGS', view_key: 'settings-system', module_key: 'settings', icon_name: 'Database', sort_order: 14, is_enabled: 1, roles: ['admin'] },
];

export function ensureRbacAndSidebarSeeded(): void {
  const tx = db.transaction(() => {
    // 1. Seed permissions catalog
    const permInsert = db.prepare('INSERT OR IGNORE INTO permissions (module_key, action_key, label) VALUES (?, ?, ?)');
    const actions = [
      ['view', 'View'],
      ['create', 'Create'],
      ['edit', 'Edit'],
      ['delete', 'Delete'],
      ['export', 'Export'],
      ['manage_assignments', 'Manage Assignments'],
    ];
    for (const mod of DEFAULT_MODULES) {
      for (const [act, lbl] of actions) {
        permInsert.run(mod, act, `${lbl} ${mod}`);
      }
    }

    // 2. Backfill usernames on users where empty
    db.exec("UPDATE users SET username = SUBSTR(email, 1, INSTR(email, '@') - 1) WHERE (username IS NULL OR username = '') AND INSTR(email, '@') > 1");

    // 3. Backfill trainer qualifications/skills if empty
    db.prepare("UPDATE trainers SET qualifications = 'M.Tech AI, AWS ML Specialty', skills = 'Python, PyTorch, LangGraph, RAG, SQL' WHERE trainer_code = 'TRN-001' AND (qualifications IS NULL OR qualifications = '')").run();
    db.prepare("UPDATE trainers SET qualifications = 'B.Tech CS, RHCE, CKA', skills = 'RHEL 9, Bash, Networking, Docker, AWS' WHERE trainer_code = 'TRN-002' AND (qualifications IS NULL OR qualifications = '')").run();
    db.prepare("UPDATE trainers SET qualifications = 'B.Tech IT, Data Engineering', skills = 'Python, Pandas, PostgreSQL, Debugging' WHERE trainer_code = 'CTN-001' AND (qualifications IS NULL OR qualifications = '')").run();
    db.prepare("UPDATE trainers SET qualifications = 'MCA, Linux Foundation', skills = 'Shell Scripting, Kubernetes, Terraform' WHERE trainer_code = 'CTN-002' AND (qualifications IS NULL OR qualifications = '')").run();

    // 4. Seed default role_permissions if none exist yet
    const rpCount = (db.prepare('SELECT COUNT(*) as c FROM role_permissions').get() as { c: number }).c;
    if (rpCount === 0) {
      const roles = db.prepare('SELECT id, role_key FROM user_roles').all() as Array<{ id: number; role_key: string }>;
      const insRp = db.prepare(
        `INSERT OR IGNORE INTO role_permissions
         (role_id, module_key, can_view, can_create, can_edit, can_delete, can_export, can_manage_assignments, data_scope)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );

      for (const r of roles) {
        for (const mod of DEFAULT_MODULES) {
          if (r.role_key === 'admin') {
            insRp.run(r.id, mod, 1, 1, 1, 1, 1, 1, 'full');
          } else if (r.role_key === 'main_trainer') {
            const map: Record<string, [number, number, number, number, number, number, string]> = {
              dashboard: [1, 0, 0, 0, 0, 0, 'assigned'],
              trainers: [1, 0, 1, 0, 0, 0, 'own'],
              batches: [1, 0, 0, 0, 0, 0, 'assigned'],
              learners: [1, 0, 1, 0, 1, 0, 'assigned'],
              courses: [1, 0, 0, 0, 0, 0, 'full'],
              syllabus: [1, 0, 1, 0, 1, 0, 'assigned'],
              sessions: [1, 1, 1, 0, 1, 0, 'assigned'],
              attendance: [1, 1, 1, 0, 1, 0, 'assigned'],
              progress: [1, 1, 1, 0, 1, 0, 'assigned'],
              reports: [1, 0, 0, 0, 1, 0, 'assigned'],
              settings: [0, 0, 0, 0, 0, 0, 'none'],
            };
            const p = map[mod] || [0, 0, 0, 0, 0, 0, 'none'];
            insRp.run(r.id, mod, ...p);
          } else if (r.role_key === 'co_trainer') {
            const map: Record<string, [number, number, number, number, number, number, string]> = {
              dashboard: [1, 0, 0, 0, 0, 0, 'assigned'],
              trainers: [1, 0, 1, 0, 0, 0, 'own'],
              batches: [1, 0, 0, 0, 0, 0, 'assigned'],
              learners: [1, 0, 0, 0, 0, 0, 'assigned'],
              courses: [1, 0, 0, 0, 0, 0, 'full'],
              syllabus: [1, 0, 1, 0, 0, 0, 'assigned'],
              sessions: [1, 0, 1, 0, 0, 0, 'assigned'],
              attendance: [1, 0, 0, 0, 0, 0, 'assigned'],
              progress: [1, 0, 1, 0, 0, 0, 'assigned'],
              reports: [1, 0, 0, 0, 0, 0, 'assigned'],
              settings: [0, 0, 0, 0, 0, 0, 'none'],
            };
            const p = map[mod] || [0, 0, 0, 0, 0, 0, 'none'];
            insRp.run(r.id, mod, ...p);
          } else if (r.role_key === 'mentor') {
            const map: Record<string, [number, number, number, number, number, number, string]> = {
              dashboard: [1, 0, 0, 0, 0, 0, 'assigned'],
              trainers: [1, 0, 1, 0, 0, 0, 'own'],
              batches: [1, 0, 0, 0, 0, 0, 'assigned'],
              learners: [1, 0, 0, 0, 0, 0, 'assigned'],
              courses: [1, 0, 0, 0, 0, 0, 'full'],
              syllabus: [1, 0, 0, 0, 0, 0, 'full'],
              sessions: [1, 0, 0, 0, 0, 0, 'assigned'],
              attendance: [1, 0, 0, 0, 0, 0, 'assigned'],
              progress: [1, 0, 1, 0, 0, 0, 'assigned'],
              reports: [1, 0, 0, 0, 1, 0, 'assigned'],
              settings: [0, 0, 0, 0, 0, 0, 'none'],
            };
            const p = map[mod] || [0, 0, 0, 0, 0, 0, 'none'];
            insRp.run(r.id, mod, ...p);
          } else {
            // student
            const map: Record<string, [number, number, number, number, number, number, string]> = {
              dashboard: [1, 0, 0, 0, 0, 0, 'own'],
              trainers: [0, 0, 0, 0, 0, 0, 'none'],
              batches: [1, 0, 0, 0, 0, 0, 'own'],
              learners: [1, 0, 0, 0, 0, 0, 'own'],
              courses: [1, 0, 0, 0, 0, 0, 'full'],
              syllabus: [1, 0, 0, 0, 0, 0, 'full'],
              sessions: [1, 0, 0, 0, 0, 0, 'own'],
              attendance: [1, 0, 0, 0, 0, 0, 'own'],
              progress: [1, 0, 0, 0, 0, 0, 'own'],
              reports: [1, 0, 0, 0, 0, 0, 'own'],
              settings: [0, 0, 0, 0, 0, 0, 'none'],
            };
            const p = map[mod] || [0, 0, 0, 0, 0, 0, 'none'];
            insRp.run(r.id, mod, ...p);
          }
        }
      }
    }

    // 5. Seed sidebar_items if empty
    const sbCount = (db.prepare('SELECT COUNT(*) as c FROM sidebar_items').get() as { c: number }).c;
    if (sbCount === 0) {
      const insSb = db.prepare(
        `INSERT INTO sidebar_items (item_key, label, group_name, view_key, module_key, icon_name, sort_order, is_enabled, visible_roles_json, is_default)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
      );
      for (const item of DEFAULT_SIDEBAR_ITEMS) {
        insSb.run(
          item.item_key,
          item.label,
          item.group_name,
          item.view_key,
          item.module_key,
          item.icon_name,
          item.sort_order,
          item.is_enabled,
          JSON.stringify(item.roles)
        );
      }
    } else {
      const hasSystemItem = db.prepare("SELECT 1 FROM sidebar_items WHERE item_key = 'settings-system'").get();
      if (!hasSystemItem) {
        db.prepare(
          `INSERT INTO sidebar_items (item_key, label, group_name, view_key, module_key, icon_name, sort_order, is_enabled, visible_roles_json, is_default)
           VALUES ('settings-system', 'Installer & Migrations', 'SETTINGS', 'settings-system', 'settings', 'Database', 14, 1, '["admin"]', 1)`
        ).run();
      }
    }

    // 6. Seed baseline applied migrations idempotently if empty
    const migCount = (db.prepare('SELECT COUNT(*) as c FROM schema_migrations').get() as { c: number }).c;
    if (migCount === 0) {
      const insMig = db.prepare(
        `INSERT OR IGNORE INTO schema_migrations (version, description, checksum, batch_no, is_destructive, reversible, status, applied_by)
         VALUES (?, ?, ?, 1, 0, 0, 'applied', 'installer')`
      );
      insMig.run('2026_12_01_001', 'Initial 29-table core training operations schema', 'sha256:init-001');
      insMig.run('2026_12_15_002', 'RBAC module permissions and dynamic sidebar catalog', 'sha256:rbac-002');
      insMig.run('2026_12_17_003', 'Non-destructive soft delete columns and trainer/session indexes', 'sha256:idx-003');
      insMig.run('2026_12_18_004', 'Migration versioning and backup snapshot tracking tables', 'sha256:mig-004');
    }
  });

  tx();
}
