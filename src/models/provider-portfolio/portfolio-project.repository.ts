import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { ClientSession, HydratedDocument, QueryFilter } from 'mongoose';
import { Model, Types } from 'mongoose';
import { AbstractRepository } from '../abstract.repository.js';
import {
  MAX_PHOTOS_PER_PROJECT,
  normalizePage,
  PageOptions,
  PortfolioPage,
  toObjectId,
} from './portfolio.shared.js';
import {
  PortfolioPhoto,
  PortfolioProject,
} from './portfolio-project.schema.js';

export interface NewProjectData {
  portfolio: Types.ObjectId;
  provider: Types.ObjectId;
  title: string;
  description: string;
  photos: PortfolioPhoto[];
}

export interface PublicIdsResult {
  publicIds: string[];
  // True when more than `limit` photos exist (the list is then truncated).
  exceeded: boolean;
}

@Injectable()
export class PortfolioProjectRepository extends AbstractRepository<PortfolioProject> {
  constructor(
    @InjectModel(PortfolioProject.name)
    private readonly projectModel: Model<PortfolioProject>,
  ) {
    super(projectModel);
  }

  // ---------------------------------------------------------------------
  // Writes (all accept an optional session so callers can use transactions)
  // ---------------------------------------------------------------------

  // No cap on the number of projects.
  public async createProject(
    data: NewProjectData,
    session?: ClientSession,
  ): Promise<HydratedDocument<PortfolioProject>> {
    const [doc] = await this.projectModel.create([data], { session });
    return doc;
  }

  public async updateOwned(
    projectId: Types.ObjectId | string,
    providerId: Types.ObjectId | string,
    changes: Partial<Pick<PortfolioProject, 'title' | 'description'>>,
    session?: ClientSession,
  ): Promise<PortfolioProject | null> {
    return this.projectModel
      .findOneAndUpdate(
        { _id: toObjectId(projectId), provider: toObjectId(providerId) },
        { $set: changes },
        { returnDocument: 'after', runValidators: true, session },
      )
      .lean<PortfolioProject>();
  }

  // Atomic per-project photo cap. For n new photos the project must NOT
  // already have a photo at index (MAX - n):
  //   n = 1 -> photos.1 must not exist (at most 1 photo currently)
  //   n = 2 -> photos.0 must not exist (no photos currently)
  // The condition targets only this project, so other projects of the same
  // Portfolio are unaffected.
  // Returns null when the project does not exist / is not owned, OR when
  // the cap would be exceeded; the caller tells them apart with findOwned.
  public async addPhotos(
    projectId: Types.ObjectId | string,
    providerId: Types.ObjectId | string,
    photos: PortfolioPhoto[],
    session?: ClientSession,
  ): Promise<PortfolioProject | null> {
    const count = photos.length;

    if (count < 1 || count > MAX_PHOTOS_PER_PROJECT) {
      throw new RangeError(
        `Photos to add must be between 1 and ${MAX_PHOTOS_PER_PROJECT}`,
      );
    }

    const capCondition = {
      [`photos.${MAX_PHOTOS_PER_PROJECT - count}`]: { $exists: false },
    };

    return this.projectModel
      .findOneAndUpdate(
        {
          _id: toObjectId(projectId),
          provider: toObjectId(providerId),
          ...capCondition,
        } as QueryFilter<PortfolioProject>,
        { $push: { photos: { $each: photos } } },
        { returnDocument: 'after', session },
      )
      .lean<PortfolioProject>();
  }

  // The filter guarantees the photo belongs to THIS project and to THIS
  // provider. Returns null when any of those does not match.
  public async removePhoto(
    projectId: Types.ObjectId | string,
    providerId: Types.ObjectId | string,
    publicId: string,
    session?: ClientSession,
  ): Promise<PortfolioProject | null> {
    return this.projectModel
      .findOneAndUpdate(
        {
          _id: toObjectId(projectId),
          provider: toObjectId(providerId),
          'photos.public_id': publicId,
        },
        { $pull: { photos: { public_id: publicId } } },
        { returnDocument: 'after', session },
      )
      .lean<PortfolioProject>();
  }

  // Returns the deleted project (so its photos can be cleaned up).
  public async deleteOwned(
    projectId: Types.ObjectId | string,
    providerId: Types.ObjectId | string,
    session?: ClientSession,
  ): Promise<PortfolioProject | null> {
    return this.projectModel
      .findOneAndDelete(
        { _id: toObjectId(projectId), provider: toObjectId(providerId) },
        { session },
      )
      .lean<PortfolioProject>();
  }

  public async deleteByPortfolio(
    portfolioId: Types.ObjectId | string,
    session?: ClientSession,
  ): Promise<number> {
    const result = await this.projectModel.deleteMany(
      { portfolio: toObjectId(portfolioId) },
      { session },
    );
    return result.deletedCount;
  }

  // ---------------------------------------------------------------------
  // Reads
  // ---------------------------------------------------------------------

  public async findOwned(
    projectId: Types.ObjectId | string,
    providerId: Types.ObjectId | string,
    session?: ClientSession,
  ): Promise<PortfolioProject | null> {
    return this.projectModel
      .findOne({
        _id: toObjectId(projectId),
        provider: toObjectId(providerId),
      })
      .session(session ?? null)
      .lean<PortfolioProject>();
  }

  // One page of a Portfolio's projects, deterministic order.
  public async findPage(
    portfolioId: Types.ObjectId | string,
    options: PageOptions = {},
  ): Promise<PortfolioPage<PortfolioProject>> {
    const { page, limit, skip } = normalizePage(options);
    const portfolio = toObjectId(portfolioId);

    const [items, total] = await Promise.all([
      this.projectModel
        .find({ portfolio })
        .sort({ createdAt: 1, _id: 1 })
        .skip(skip)
        .limit(limit)
        .lean<PortfolioProject[]>(),
      this.projectModel.countDocuments({ portfolio }),
    ]);

    return { items, total, page, limit };
  }

  public async countByPortfolio(
    portfolioId: Types.ObjectId | string,
    session?: ClientSession,
  ): Promise<number> {
    return this.projectModel.countDocuments(
      { portfolio: toObjectId(portfolioId) },
      { session },
    );
  }

  // Projects without any photo (they block approval).
  public async countWithoutPhotos(
    portfolioId: Types.ObjectId | string,
    session?: ClientSession,
  ): Promise<number> {
    return this.projectModel.countDocuments(
      { portfolio: toObjectId(portfolioId), photos: { $size: 0 } },
      { session },
    );
  }

  // projectsCount for several Portfolios at once (list responses).
  public async countByPortfolioIds(
    portfolioIds: (Types.ObjectId | string)[],
  ): Promise<Map<string, number>> {
    const counts = new Map<string, number>();
    if (portfolioIds.length === 0) return counts;

    const rows = await this.projectModel.aggregate<{
      _id: Types.ObjectId;
      count: number;
    }>([
      { $match: { portfolio: { $in: portfolioIds.map(toObjectId) } } },
      { $group: { _id: '$portfolio', count: { $sum: 1 } } },
    ]);

    for (const row of rows) counts.set(row._id.toString(), row.count);
    return counts;
  }

  // Collects the public_id of every photo of a Portfolio using a cursor.
  // Stops after `limit + 1` ids so the caller can reject oversized deletions
  // without loading everything.
  public async collectPublicIds(
    portfolioId: Types.ObjectId | string,
    limit: number,
    session?: ClientSession,
  ): Promise<PublicIdsResult> {
    const publicIds: string[] = [];

    const cursor = this.projectModel
      .find({ portfolio: toObjectId(portfolioId) })
      .select('photos.public_id')
      .session(session ?? null)
      .lean<Pick<PortfolioProject, 'photos'>>()
      .cursor();

    for await (const project of cursor) {
      for (const photo of project.photos ?? []) {
        publicIds.push(photo.public_id);
        if (publicIds.length > limit) {
          await cursor.close();
          return { publicIds: publicIds.slice(0, limit), exceeded: true };
        }
      }
    }

    return { publicIds, exceeded: false };
  }
}