// In-memory data store with dummy seed data.
// The shape mirrors database/schema.sql so the store can later be replaced by a
// PostgreSQL repository without touching the route logic.
import { hashPassword } from './auth.js';

export const DEMO_PASSWORD = 'Demo@1234';

function lead(id, orgId, name, company, status, assignedTo, index) {
  return {
    id,
    orgId,
    name,
    email: `${name.split(' ')[0].toLowerCase()}@example.test`,
    phone: `+91 98000 0000${index}`,
    company,
    status,
    notes: '',
    assignedTo,
    createdBy: assignedTo,
    createdAt: new Date(Date.now() - index * 3600_000).toISOString(),
  };
}

export function createStore() {
  const passwordHash = hashPassword(DEMO_PASSWORD);

  return {
    orgs: [
      { id: 'org_acme', name: 'Acme Realty' },
      { id: 'org_bharat', name: 'Bharat Solar Leads' },
    ],

    templates: [
      {
        id: 'tpl_junior', orgId: 'org_acme', name: 'Junior Caller', visibility: 'assigned',
        permissions: { 'lead.view': true, 'lead.create': false, 'lead.edit': true,
          'lead.delete': false, 'lead.export': false, 'lead.assign': false },
      },
      {
        id: 'tpl_senior', orgId: 'org_acme', name: 'Senior Caller', visibility: 'assigned',
        permissions: { 'lead.view': true, 'lead.create': true, 'lead.edit': true,
          'lead.delete': false, 'lead.export': false, 'lead.assign': false },
      },
      {
        id: 'tpl_manager', orgId: 'org_acme', name: 'Manager', visibility: 'all',
        permissions: { 'lead.view': true, 'lead.create': true, 'lead.edit': true,
          'lead.delete': true, 'lead.export': true, 'lead.assign': true },
      },
      {
        id: 'tpl_rep', orgId: 'org_bharat', name: 'Field Rep', visibility: 'assigned',
        permissions: { 'lead.view': true, 'lead.create': true, 'lead.edit': true,
          'lead.delete': false, 'lead.export': false, 'lead.assign': false },
      },
    ],

    users: [
      { id: 'u_owner_acme', orgId: 'org_acme', name: 'Asha Owner', email: 'owner@acme.test',
        isOwner: true, templateId: null, passwordHash },
      { id: 'u_junior_acme', orgId: 'org_acme', name: 'Priya Junior', email: 'junior@acme.test',
        isOwner: false, templateId: 'tpl_junior', passwordHash },
      { id: 'u_senior_acme', orgId: 'org_acme', name: 'Rahul Senior', email: 'senior@acme.test',
        isOwner: false, templateId: 'tpl_senior', passwordHash },
      { id: 'u_manager_acme', orgId: 'org_acme', name: 'Neha Manager', email: 'manager@acme.test',
        isOwner: false, templateId: 'tpl_manager', passwordHash },
      { id: 'u_owner_bharat', orgId: 'org_bharat', name: 'Vikram Owner', email: 'owner@bharat.test',
        isOwner: true, templateId: null, passwordHash },
      { id: 'u_rep_bharat', orgId: 'org_bharat', name: 'Kiran Rep', email: 'rep@bharat.test',
        isOwner: false, templateId: 'tpl_rep', passwordHash },
    ],

    leads: [
      lead('l_acme_1', 'org_acme', 'Ananya Rao', 'Rao Interiors', 'New', 'u_junior_acme', 1),
      lead('l_acme_2', 'org_acme', 'Vikram Shah', 'Shah Traders', 'Contacted', 'u_junior_acme', 2),
      lead('l_acme_3', 'org_acme', 'Meera Kapoor', 'Kapoor Designs', 'Qualified', 'u_senior_acme', 3),
      lead('l_acme_4', 'org_acme', 'Arjun Mehta', 'Mehta Foods', 'New', 'u_senior_acme', 4),
      lead('l_acme_5', 'org_acme', 'Sana Khan', 'Khan Textiles', 'New', 'u_manager_acme', 5),
      lead('l_acme_6', 'org_acme', 'Dev Patel', 'Patel Motors', 'Lost', 'u_owner_acme', 6),
      lead('l_bharat_1', 'org_bharat', 'Kiran Joshi', 'Joshi Farms', 'New', 'u_rep_bharat', 1),
      lead('l_bharat_2', 'org_bharat', 'Ravi Nair', 'Nair Rooftops', 'Contacted', 'u_owner_bharat', 2),
    ],
  };
}
