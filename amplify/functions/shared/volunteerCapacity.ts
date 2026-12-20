export type VolunteerVehicleType =
  | 'CargoVan'
  | 'Hatchback'
  | 'SUV'
  | 'ECargoBike'

export const VEHICLE_CAPACITY_LIMITS: Record<
  VolunteerVehicleType,
  { readonly min: number; readonly max: number }
> = {
  ECargoBike: { min: 1, max: 40 },
  Hatchback: { min: 1, max: 60 },
  SUV: { min: 1, max: 100 },
  CargoVan: { min: 1, max: 250 },
}

/**
 * Validates volunteer vehicle type, capacity range consistency, and delivery quantity fit.
 */
export function assertVolunteerCapacityFits(
  vehicleType: string,
  maxUnitsCapacity: number,
  deliveryQuantity: number,
): VolunteerVehicleType {
  if (!Object.hasOwn(VEHICLE_CAPACITY_LIMITS, vehicleType)) {
    throw new Error(`Unsupported volunteer vehicle type: ${vehicleType}`)
  }

  const typedVehicle = vehicleType as VolunteerVehicleType
  const bounds = VEHICLE_CAPACITY_LIMITS[typedVehicle]

  if (
    typeof maxUnitsCapacity !== 'number' ||
    !Number.isInteger(maxUnitsCapacity) ||
    maxUnitsCapacity < bounds.min ||
    maxUnitsCapacity > bounds.max
  ) {
    throw new Error(
      `Volunteer vehicle type ${typedVehicle} is inconsistent with maxUnitsCapacity (${maxUnitsCapacity}; allowed ${bounds.min}–${bounds.max}).`,
    )
  }

  if (
    typeof deliveryQuantity !== 'number' ||
    !Number.isInteger(deliveryQuantity) ||
    deliveryQuantity <= 0
  ) {
    throw new Error('Delivery quantity must be a positive integer.')
  }

  if (deliveryQuantity > maxUnitsCapacity) {
    throw new Error(
      `Delivery quantity (${deliveryQuantity}) exceeds volunteer maxUnitsCapacity (${maxUnitsCapacity} for ${typedVehicle}).`,
    )
  }

  return typedVehicle
}
