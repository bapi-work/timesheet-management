import { PrismaClient, UserRole } from '@prisma/client';
import bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

async function main() {
  if (process.env.NODE_ENV === 'production' && process.env.ALLOW_DEMO_SEED !== 'true') {
    throw new Error('Refusing to create demo accounts with published passwords in production. The first-run admin is created automatically on startup.');
  }

  console.log('Seeding database...');

  const org = await prisma.organization.findFirst() ?? await prisma.organization.upsert({
    where: { code: 'ACME' },
    update: {},
    create: {
      name: 'Acme Corporation',
      code: 'ACME',
      timezone: 'America/New_York',
      workingHoursPerDay: 8,
      workingDaysPerWeek: 5,
      timesheetPeriod: 'WEEKLY',
      overtimeThreshold: 8,
    },
  });

  const dept = await prisma.department.upsert({
    where: { organizationId_code: { organizationId: org.id, code: 'IT' } },
    update: {},
    create: {
      name: 'Information Technology',
      code: 'IT',
      organizationId: org.id,
    },
  });

  const adminHash = await bcrypt.hash('Admin@123', 12);

  const admin = await prisma.user.upsert({
    where: { email: 'admin@acme.com' },
    update: {},
    create: {
      employeeId: 'EMP001',
      email: 'admin@acme.com',
      passwordHash: adminHash,
      firstName: 'System',
      lastName: 'Administrator',
      role: UserRole.SYSTEM_ADMIN,
      organizationId: org.id,
      departmentId: dept.id,
      joinDate: new Date(),
      isActive: true,
    },
  });

  const hrHash = await bcrypt.hash('HRAdmin@123', 12);

  await prisma.user.upsert({
    where: { email: 'hr@acme.com' },
    update: {},
    create: {
      employeeId: 'EMP002',
      email: 'hr@acme.com',
      passwordHash: hrHash,
      firstName: 'HR',
      lastName: 'Manager',
      role: UserRole.HR_ADMIN,
      organizationId: org.id,
      departmentId: dept.id,
      joinDate: new Date(),
      isActive: true,
    },
  });

  const empHash = await bcrypt.hash('Employee@123', 12);

  const employee = await prisma.user.upsert({
    where: { email: 'john.doe@acme.com' },
    update: {},
    create: {
      employeeId: 'EMP003',
      email: 'john.doe@acme.com',
      passwordHash: empHash,
      firstName: 'John',
      lastName: 'Doe',
      role: UserRole.EMPLOYEE,
      organizationId: org.id,
      departmentId: dept.id,
      managerId: admin.id,
      joinDate: new Date(),
      isActive: true,
    },
  });

  const internalProject = await prisma.project.upsert({
    where: { organizationId_code: { organizationId: org.id, code: 'PROJ-001' } },
    update: {},
    create: {
      organizationId: org.id,
      name: 'Internal Operations',
      code: 'PROJ-001',
      description: 'Internal operational tasks',
      billable: false,
      status: 'ACTIVE',
    },
  });

  const portalProject = await prisma.project.upsert({
    where: { organizationId_code: { organizationId: org.id, code: 'PROJ-002' } },
    update: {},
    create: {
      organizationId: org.id,
      name: 'Client Portal Development',
      code: 'PROJ-002',
      description: 'Client-facing portal development',
      billable: true,
      status: 'ACTIVE',
      budgetHours: 2000,
    },
  });

  // Without membership and tasks the demo employee has nothing to log time against
  const projectTasks: [typeof internalProject, string[]][] = [
    [internalProject, ['Meetings', 'Administration', 'Training']],
    [portalProject, ['Frontend Development', 'Backend Development', 'Testing']],
  ];
  for (const [project, taskNames] of projectTasks) {
    await prisma.projectMember.upsert({
      where: { projectId_userId: { projectId: project.id, userId: employee.id } },
      update: {},
      create: { projectId: project.id, userId: employee.id, role: 'MEMBER' },
    });
    for (const name of taskNames) {
      const exists = await prisma.task.findFirst({ where: { projectId: project.id, name } });
      if (!exists) await prisma.task.create({ data: { projectId: project.id, name, isBillable: project.billable } });
    }
  }

  const currentYear = new Date().getFullYear();
  // Thanksgiving is the fourth Thursday of November
  const nov1 = new Date(`${currentYear}-11-01`);
  const thanksgivingDay = 1 + ((4 - nov1.getUTCDay() + 7) % 7) + 21;
  const holidays = [
    { name: "New Year's Day", date: new Date(`${currentYear}-01-01`) },
    { name: 'Independence Day', date: new Date(`${currentYear}-07-04`) },
    { name: 'Thanksgiving', date: new Date(`${currentYear}-11-${thanksgivingDay}`) },
    { name: 'Christmas Day', date: new Date(`${currentYear}-12-25`) },
  ];

  for (const h of holidays) {
    await prisma.holiday.upsert({
      where: { organizationId_date: { organizationId: org.id, date: h.date } },
      update: {},
      create: { ...h, organizationId: org.id },
    });
  }

  console.log('Seed complete.');
  console.log('Admin: admin@acme.com / Admin@123');
  console.log('HR:    hr@acme.com    / HRAdmin@123');
  console.log('Employee: john.doe@acme.com / Employee@123');
}

main()
  .catch(console.error)
  .finally(() => prisma.$disconnect());
