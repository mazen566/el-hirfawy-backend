import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { MongooseModule } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import type { Model } from 'mongoose';
import sharp from 'sharp';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  AccountStatus,
  CloudinaryService,
  PortfolioStatus,
  UserRole,
  VerificationStatus,
} from '../../common/index.js';
import {
  Admin,
  Customer,
  Provider,

} from '../../models/index.js';
import { ProviderPortfolioModule } from './provider-portfolio.module.js';

process.env.ACCESS_JWT_SECRET = 'e2e-secret';

let seq = 0;

describe('Provider Portfolio (e2e)', () => {
  let app: INestApplication;
  let replSet: MongoMemoryReplSet;
  let jwt: JwtService;

  let providerModel: Model<Provider>;
  let customerModel: Model<Customer>;
  let adminModel: Model<Admin>;
  let uploaded = 0;

  const cloudinaryMock = {
    uploadImage: vi.fn(async () => {
      uploaded += 1;
      return { public_id: `e2e/${uploaded}`, secure_url: `https://cdn/e2e/${uploaded}` };
    }),
    deleteImage: vi.fn(async () => undefined),
  };

  const png = () =>
    sharp({
      create: { width: 20, height: 20, channels: 3, background: '#ff0000' },
    })
      .png()
      .toBuffer();

  const baseFields = (kind: string) => {
    seq += 1;
    return {
      firstName: `${kind}${seq}`,
      lastName: 'E2E',
      email: `${kind.toLowerCase()}${seq}@e2e.com`,
      phone: `+2011${String(seq).padStart(8, '0')}`,
      dateOfBirth: new Date('1990-01-01'),
      password: 'hashed',
      status: AccountStatus.ACTIVE,
    };
  };

  const tokenFor = (id: unknown, role: UserRole) =>
    jwt.sign(
      { _id: String(id), role, email: 'x@x.com' },
      { secret: process.env.ACCESS_JWT_SECRET, expiresIn: '1h' },
    );

  const makeProvider = async (verification = VerificationStatus.APPROVED) => {
    const doc = await new providerModel({
      ...baseFields('Provider'),
      verificationStatus: verification,
      service: 'Plumbing',
    }).save();
    return { id: doc._id, token: tokenFor(doc._id, UserRole.PROVIDER) };
  };

  const makeCustomer = async () => {
    const doc = await new customerModel(baseFields('Customer')).save();
    return { id: doc._id, token: tokenFor(doc._id, UserRole.CUSTOMER) };
  };

  const makeAdmin = async () => {
    const doc = await new adminModel(baseFields('Admin')).save();
    return { id: doc._id, token: tokenFor(doc._id, UserRole.ADMIN) };
  };

  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  beforeAll(async () => {
    replSet = await MongoMemoryReplSet.create({
  replSet: { count: 1 },
  instanceOpts: [{ launchTimeout: 60000 }],
});

    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
        MongooseModule.forRoot(replSet.getUri(), { dbName: 'portfolio_e2e' }),
        ProviderPortfolioModule,
      ],
    })
      .overrideProvider(CloudinaryService)
      .useValue(cloudinaryMock)
      .compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();

    jwt = new JwtService();

    const connection = (await import('@nestjs/mongoose')).getConnectionToken();
    const conn = app.get<mongoose.Connection>(connection);

    providerModel = conn.model<Provider>(Provider.name);
    customerModel = conn.model<Customer>(Customer.name);
    adminModel = conn.model<Admin>(Admin.name);
  }, 600_000);

  afterAll(async () => {
    await app?.close();
    await replSet?.stop();
  });

  const createProject = (token: string, fields = { title: 'Bathroom', description: 'Renovation' }, photos = 0) => {
    const req = request(app.getHttpServer())
      .post('/provider-portfolios/me/projects')
      .set(auth(token))
      .field('title', fields.title)
      .field('description', fields.description);
    return { req, photos };
  };

  const send = async (token: string, photoCount = 0, fields?: { title: string; description: string }) => {
    const { req } = createProject(token, fields);
    for (let i = 0; i < photoCount; i += 1) {
      req.attach('photos', await png(), { filename: `p${i}.png`, contentType: 'image/png' });
    }
    return req;
  };

  it('full cycle: create, admin approves, customer sees it, photo removal hides it again', async () => {
    const provider = await makeProvider();
    const admin = await makeAdmin();
    const customer = await makeCustomer();

    const created = await send(provider.token, 2);
    expect(created.status).toBe(201);
    expect(created.body.success).toBe(true);
    const projectId = created.body.data.id as string;
    const firstPublicId = created.body.data.photos[0].public_id as string;
    expect(created.body.data.photos).toHaveLength(2);

    // Provider portfolio details (no projects array)
    const mine = await request(app.getHttpServer())
      .get('/provider-portfolios/me')
      .set(auth(provider.token));
    expect(mine.status).toBe(200);
    expect(mine.body.data.status).toBe(PortfolioStatus.PENDING);
    expect(mine.body.data.projectsCount).toBe(1);
    expect(mine.body.data).not.toHaveProperty('projects');
    const portfolioId = mine.body.data.id as string;

    // Hidden while pending
    const hidden = await request(app.getHttpServer())
      .get(`/provider-portfolios/${portfolioId}`)
      .set(auth(customer.token));
    expect(hidden.status).toBe(404);

    // Admin sees contentVersion and approves with it
    const details = await request(app.getHttpServer())
      .get(`/provider-portfolios/admin/${portfolioId}`)
      .set(auth(admin.token));
    expect(details.status).toBe(200);
    const expectedVersion = details.body.data.contentVersion as number;

    const approved = await request(app.getHttpServer())
      .patch(`/provider-portfolios/admin/${portfolioId}/approve`)
      .set(auth(admin.token))
      .send({ expectedVersion });
    expect(approved.status).toBe(200);
    expect(approved.body.data.status).toBe(PortfolioStatus.APPROVED);

    // Customer sees it (portfolio, by provider, list) and projects without public_id
    const visible = await request(app.getHttpServer())
      .get(`/provider-portfolios/provider/${provider.id}`)
      .set(auth(customer.token));
    expect(visible.status).toBe(200);
    expect(visible.body.data).not.toHaveProperty('projects');

    const projectsPage = await request(app.getHttpServer())
      .get(`/provider-portfolios/${portfolioId}/projects?page=1&limit=10`)
      .set(auth(customer.token));
    expect(projectsPage.status).toBe(200);
    expect(projectsPage.body.data.total).toBe(1);
    expect(JSON.stringify(projectsPage.body)).not.toContain('public_id');

    const list = await request(app.getHttpServer())
      .get('/provider-portfolios')
      .set(auth(customer.token));
    expect(list.status).toBe(200);
    expect(list.body.data.items.map((i: { id: string }) => i.id)).toContain(portfolioId);

    // Removing a photo resets to PENDING and hides it again
    const removed = await request(app.getHttpServer())
      .delete(`/provider-portfolios/me/projects/${projectId}/photos`)
      .query({ publicId: firstPublicId })
      .set(auth(provider.token));
    expect(removed.status).toBe(200);

    const after = await request(app.getHttpServer())
      .get(`/provider-portfolios/${portfolioId}`)
      .set(auth(customer.token));
    expect(after.status).toBe(404);
  });

  it('a project without photos blocks approval, and adding a photo unblocks it', async () => {
    const provider = await makeProvider();
    const admin = await makeAdmin();

    const created = await send(provider.token, 0);
    expect(created.status).toBe(201);
    const projectId = created.body.data.id as string;

    const mine = await request(app.getHttpServer()).get('/provider-portfolios/me').set(auth(provider.token));
    expect(mine.body.data.projectsWithoutPhotosCount).toBe(1);
    const portfolioId = mine.body.data.id as string;

    const blocked = await request(app.getHttpServer())
      .patch(`/provider-portfolios/admin/${portfolioId}/approve`)
      .set(auth(admin.token))
      .send({ expectedVersion: 1 });
    expect(blocked.status).toBe(400);

    const addReq = request(app.getHttpServer())
      .post(`/provider-portfolios/me/projects/${projectId}/photos`)
      .set(auth(provider.token))
      .attach('photos', await png(), { filename: 'a.png', contentType: 'image/png' });
    expect((await addReq).status).toBe(201);

    const details = await request(app.getHttpServer())
      .get(`/provider-portfolios/admin/${portfolioId}`)
      .set(auth(admin.token));
    const ok = await request(app.getHttpServer())
      .patch(`/provider-portfolios/admin/${portfolioId}/approve`)
      .set(auth(admin.token))
      .send({ expectedVersion: details.body.data.contentVersion });
    expect(ok.status).toBe(200);
  });

  it('approve with a stale expectedVersion returns 409', async () => {
    const provider = await makeProvider();
    const admin = await makeAdmin();
    await send(provider.token, 1);
    const mine = await request(app.getHttpServer()).get('/provider-portfolios/me').set(auth(provider.token));
    const portfolioId = mine.body.data.id as string;

    const res = await request(app.getHttpServer())
      .patch(`/provider-portfolios/admin/${portfolioId}/approve`)
      .set(auth(admin.token))
      .send({ expectedVersion: 0 });
    expect(res.status).toBe(409);
  });

  it('approve/reject require expectedVersion', async () => {
    const admin = await makeAdmin();
    const id = new mongoose.Types.ObjectId().toString();

    expect(
      (await request(app.getHttpServer()).patch(`/provider-portfolios/admin/${id}/approve`).set(auth(admin.token)).send({})).status,
    ).toBe(400);
    expect(
      (await request(app.getHttpServer()).patch(`/provider-portfolios/admin/${id}/reject`).set(auth(admin.token)).send({ reason: 'x' })).status,
    ).toBe(400);
  });

  it('three files are rejected (400 or 413) and nothing is uploaded', async () => {
    const provider = await makeProvider();
    const before = cloudinaryMock.uploadImage.mock.calls.length;

    const res = await send(provider.token, 3);

    expect([400, 413]).toContain(res.status);
    expect(cloudinaryMock.uploadImage.mock.calls.length).toBe(before);
  });

  it('rejects status / provider / verificationStatus in the body with 400', async () => {
    const provider = await makeProvider();

    for (const field of ['status', 'provider', 'verificationStatus']) {
      const res = await request(app.getHttpServer())
        .post('/provider-portfolios/me/projects')
        .set(auth(provider.token))
        .field('title', 't')
        .field('description', 'd')
        .field(field, 'Approved');
      expect(res.status).toBe(400);
    }
  });

  it('a provider whose verification is PENDING (account ACTIVE) gets 403 on writes but can read', async () => {
    const provider = await makeProvider(VerificationStatus.PENDING);

    const write = await send(provider.token, 0);
    expect(write.status).toBe(403);

    const read = await request(app.getHttpServer()).get('/provider-portfolios/me').set(auth(provider.token));
    expect(read.status).toBe(404); // no portfolio yet, but not a 403
  });

  it('a provider rejected by an admin (account PENDING) gets 401 with an old token', async () => {
    const provider = await makeProvider(VerificationStatus.REJECTED);
    await providerModel.updateOne({ _id: provider.id }, { status: AccountStatus.PENDING });

    const res = await send(provider.token, 0);
    expect(res.status).toBe(401);
  });

  it('role checks: customers and providers cannot use admin routes, and vice versa', async () => {
    const provider = await makeProvider();
    const customer = await makeCustomer();
    const admin = await makeAdmin();

    const asCustomer = await request(app.getHttpServer()).get('/provider-portfolios/admin').set(auth(customer.token));
    const asProvider = await request(app.getHttpServer()).get('/provider-portfolios/admin').set(auth(provider.token));
    const customerOnProviderRoute = await request(app.getHttpServer()).get('/provider-portfolios/me').set(auth(customer.token));
    const adminOnCustomerRoute = await request(app.getHttpServer()).get('/provider-portfolios').set(auth(admin.token));
    const anonymous = await request(app.getHttpServer()).get('/provider-portfolios');

    expect(asCustomer.status).toBe(403);
    expect(asProvider.status).toBe(403);
    expect(customerOnProviderRoute.status).toBe(403);
    expect(adminOnCustomerRoute.status).toBe(403);
    expect(anonymous.status).toBe(401);
  });

  it('paginates the provider projects', async () => {
    const provider = await makeProvider();
    for (let i = 0; i < 3; i += 1) {
      await send(provider.token, 0, { title: `P${i}`, description: 'd' });
    }

    const page1 = await request(app.getHttpServer()).get('/provider-portfolios/me/projects?page=1&limit=2').set(auth(provider.token));
    const page2 = await request(app.getHttpServer()).get('/provider-portfolios/me/projects?page=2&limit=2').set(auth(provider.token));

    expect(page1.body.data).toMatchObject({ total: 3, page: 1, limit: 2 });
    expect(page1.body.data.items.map((p: { title: string }) => p.title)).toEqual(['P0', 'P1']);
    expect(page2.body.data.items.map((p: { title: string }) => p.title)).toEqual(['P2']);

    const tooBig = await request(app.getHttpServer()).get('/provider-portfolios/me/projects?limit=51').set(auth(provider.token));
    expect(tooBig.status).toBe(400);
  });

  it('admin cleanup-jobs routes are reachable (not swallowed by admin/:id)', async () => {
    const admin = await makeAdmin();

    const list = await request(app.getHttpServer()).get('/provider-portfolios/admin/cleanup-jobs').set(auth(admin.token));
    expect(list.status).toBe(200);
    expect(list.body.data).toMatchObject({ total: 0, items: [] });

    const retryMissing = await request(app.getHttpServer())
      .post(`/provider-portfolios/admin/cleanup-jobs/${new mongoose.Types.ObjectId()}/retry`)
      .set(auth(admin.token));
    expect(retryMissing.status).toBe(404);
  });

  it('hard-deletes the portfolio and hides it', async () => {
    const provider = await makeProvider();
    await send(provider.token, 1);

    const del = await request(app.getHttpServer()).delete('/provider-portfolios/me').set(auth(provider.token));
    expect(del.status).toBe(200);

    const mine = await request(app.getHttpServer()).get('/provider-portfolios/me').set(auth(provider.token));
    expect(mine.status).toBe(404);
  });
});