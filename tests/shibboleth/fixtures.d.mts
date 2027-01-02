export declare function readFixtures(): Promise<
  { name: string; xml: string }[]
>;
export declare function addPerson(
  directory: string,
  username: string,
): Promise<void>;
export declare function tomcatPort(directory: string): Promise<string>;
