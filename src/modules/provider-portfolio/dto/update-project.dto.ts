import { Transform } from 'class-transformer';
import {
  IsNotEmpty,
  IsString,
  MaxLength,
  registerDecorator,
  ValidateIf,
  ValidationArguments,
  ValidationOptions,
} from 'class-validator';
import {
  PROJECT_DESCRIPTION_MAX_LENGTH,
  PROJECT_TITLE_MAX_LENGTH,
} from '../../../models/provider-portfolio/portfolio.shared.js';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

// Fails when neither `title` nor `description` carries a real value
// (undefined and null both count as "not sent").
function AtLeastOneOf(
  properties: string[],
  validationOptions?: ValidationOptions,
) {
  return (object: object, propertyName: string) => {
    registerDecorator({
      name: 'atLeastOneOf',
      target: object.constructor,
      propertyName,
      constraints: properties,
      options: validationOptions,
      validator: {
        validate(_value: unknown, args: ValidationArguments) {
          const target = args.object as Record<string, unknown>;
          return args.constraints.some(
            (property: string) =>
              target[property] !== undefined && target[property] !== null,
          );
        },
        defaultMessage(args: ValidationArguments) {
          return `At least one of these fields is required: ${args.constraints.join(', ')}`;
        },
      },
    });
  };
}

// Skips validation only when the field was NOT sent (undefined), unless
// NO field was sent at all: then validation runs so that AtLeastOneOf can
// reject the empty body. An explicit null is always validated (and rejected).
const SkipIfUndefined = () =>
  ValidateIf((object: object, value: unknown) => {
    if (value !== undefined) return true;
    const target = object as Record<string, unknown>;
    return target.title === undefined && target.description === undefined;
  });

export class UpdateProjectDto {
  @AtLeastOneOf(['title', 'description'], { always: true })
  @Transform(trim)
  @SkipIfUndefined()
  @IsString()
  @IsNotEmpty()
  @MaxLength(PROJECT_TITLE_MAX_LENGTH)
  title?: string;

  @Transform(trim)
  @SkipIfUndefined()
  @IsString()
  @IsNotEmpty()
  @MaxLength(PROJECT_DESCRIPTION_MAX_LENGTH)
  description?: string;
}