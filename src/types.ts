import type { ObjectId } from "mongodb";

export type Role = "customer" | "vendor" | "admin";

export type SubscriptionPlan = "free" | "premium";

/** The user attached to a request by verifyJWT. */
export interface AuthUser {
  id: string;
  email: string;
  name: string;
  image: string | null;
  role: Role;
  businessName: string | null;
  subscriptionPlan: SubscriptionPlan;
  subscriptionExpiresAt: Date | null;
}

/** Payload stored in the 7-day API JWT. */
export interface JwtPayload {
  id: string;
  email: string;
  role: Role;
  iat?: number;
  exp?: number;
}

export type ServiceStatus = "pending" | "approved" | "rejected";
export type BookingStatus = "pending" | "accepted" | "rejected" | "cancelled";

/** MongoDB document shapes (the `_id` comes from the driver). */
export interface UserDoc {
  _id?: ObjectId;
  name: string;
  email: string;
  emailVerified?: boolean;
  image?: string | null;
  role?: Role;
  businessName?: string | null;
  isBlocked?: boolean;
  subscriptionPlan?: SubscriptionPlan;
  subscriptionExpiresAt?: Date | null;
  createdAt?: Date;
  updatedAt?: Date;
}

export interface ServiceDoc {
  _id?: ObjectId;
  serviceName: string;
  category: string;
  description: string;
  price: number;
  location: string;
  images: string[];
  vendorId: string;
  status: ServiceStatus;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface BookingDoc {
  _id?: ObjectId;
  serviceId: string;
  vendorId: string;
  customerId: string;
  customerName?: string | null;
  eventDate: string;
  eventLocation: string;
  message: string;
  status: BookingStatus;
  createdAt: Date;
  updatedAt: Date;
}

export interface TransactionDoc {
  _id?: ObjectId;
  vendorId: string;
  plan: string;
  amount: number;
  currency: string;
  stripeSessionId: string;
  stripeSubscriptionId: string | null;
  status: string;
  createdAt: Date;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

export {};
