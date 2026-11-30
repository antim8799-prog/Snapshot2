export type CategoryName =
  | 'Documents'
  | 'Images'
  | 'Videos'
  | 'Audio'
  | 'Archives'
  | 'Code'
  | 'Installers'
  | 'Miscellaneous';

export interface PreviewFileItem {
  index: number;
  originalName: string;
  extension: string;
  category: CategoryName;
  archivePath: string;
  wasRenamed: boolean;
  size: number;
}

export interface CategorySummary {
  category: CategoryName;
  count: number;
  bytes: number;
}

export interface PreviewResponse {
  items: PreviewFileItem[];
  categories: CategorySummary[];
  totalFiles: number;
  totalBytes: number;
  limits: {
    maxFiles: number;
    maxTotalBytes: number;
  };
}
