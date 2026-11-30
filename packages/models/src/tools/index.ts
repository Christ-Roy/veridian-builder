export interface CheckErrorsResult {
    success: boolean;
    message: string;
    errors: {
        sourceId: string;
        type: string;
        content: string;
        branchId: string;
        branchName: string;
    }[];
    count: number;
}
