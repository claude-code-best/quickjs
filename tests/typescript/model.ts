export interface Item { label: string }
export enum Status { Pending = 41, Ready }
export class Box<T> {
    constructor(public readonly value: T) {}
}
export namespace Format {
    export function label(item: Item): string {
        return `${item.label}:${Status.Ready}`;
    }
}
export const isMain = import.meta.main;
export const url = import.meta.url;
